// ML-05 · Segmentación de clientes con K-means sobre RFM (recencia, frecuencia, monto).
// Es el "ETL nocturno" que pidió el docente: lee el historial, agrupa a los clientes y guarda el
// resultado en la tabla segmentos_cliente (y en clientes.segmento) para que las apps solo lo lean.
// El mismo análisis está explicado paso a paso en notebooks/segmentacion_kmeans.ipynb (Colab).
const { query, transaccion } = require('./db');

const K = 4;
const NOMBRES = { ALTO_VALOR: 'Alto valor', FRECUENTE: 'Frecuente', OCASIONAL: 'Ocasional', EN_RIESGO: 'En riesgo' };
// Venta cruzada: descuento según el segmento y orden de módulos a ofrecer
const DESCUENTO = { ALTO_VALOR: 15, FRECUENTE: 10, OCASIONAL: 5, EN_RIESGO: 20 };
const MODULOS = ['CHAT-01', 'WEB-01', 'INV-01', 'PLA-01', 'SOP-01', 'CRM-01'];

// Generador pseudoaleatorio con semilla: el resultado es siempre el mismo con los mismos datos
function rng(semilla) {
    let s = semilla >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const dist2 = (a, b) => a.reduce((t, v, i) => t + (v - b[i]) ** 2, 0);

// K-means con inicialización k-means++ y varios reinicios; devuelve el de menor inercia
function kmeans(X, k, { reinicios = 10, iter = 100, semilla = 42 } = {}) {
    const azar = rng(semilla);
    let mejor = null;
    for (let r = 0; r < reinicios; r++) {
        const c = [X[Math.floor(azar() * X.length)].slice()];
        while (c.length < k) {
            const d = X.map(x => Math.min(...c.map(m => dist2(x, m))));
            let u = azar() * d.reduce((a, b) => a + b, 0), i = 0;
            while (u > d[i] && i < X.length - 1) { u -= d[i]; i++; }
            c.push(X[i].slice());
        }
        let asig = new Array(X.length).fill(0);
        for (let t = 0; t < iter; t++) {
            const nueva = X.map(x => c.reduce((bi, m, j) => (dist2(x, m) < dist2(x, c[bi]) ? j : bi), 0));
            const cambio = nueva.some((v, i) => v !== asig[i]);
            asig = nueva;
            for (let j = 0; j < k; j++) {
                const miembros = X.filter((_, i) => asig[i] === j);
                if (miembros.length) c[j] = miembros[0].map((_, d) => miembros.reduce((s, m) => s + m[d], 0) / miembros.length);
            }
            if (!cambio && t > 0) break;
        }
        const inercia = X.reduce((s, x, i) => s + dist2(x, c[asig[i]]), 0);
        if (!mejor || inercia < mejor.inercia) mejor = { centros: c, asig, inercia };
    }
    return mejor;
}

// Silueta promedio (calidad de los grupos: cerca de 1 = grupos bien separados)
function silueta(X, asig, k) {
    let suma = 0;
    for (let i = 0; i < X.length; i++) {
        const prom = Array.from({ length: k }, (_, j) => {
            const m = X.filter((_, h) => asig[h] === j && h !== i);
            return m.length ? m.reduce((s, x) => s + Math.sqrt(dist2(X[i], x)), 0) / m.length : 0;
        });
        const a = prom[asig[i]];
        const b = Math.min(...prom.filter((_, j) => j !== asig[i] && X.some((_, h) => asig[h] === j)));
        suma += (b - a) / Math.max(a, b) || 0;
    }
    return suma / X.length;
}

async function datosRfm() {
    const r = await query(`
        WITH compras AS (
            SELECT l.cliente_id, co.respondida_en AS fecha, co.total
            FROM cotizaciones co JOIN leads l ON l.id = co.lead_id
            WHERE co.estado = 'ACEPTADA' AND l.cliente_id IS NOT NULL)
        SELECT c.id, c.razon_social,
               COALESCE(CURRENT_DATE - max(p.fecha)::date, 999)::int AS recencia,
               count(p.fecha)::int AS frecuencia, COALESCE(sum(p.total), 0)::float8 AS monto,
               COALESCE((SELECT array_agg(DISTINCT pr.codigo) FROM cotizaciones co2 JOIN leads l2 ON l2.id = co2.lead_id
                         JOIN cotizacion_detalle d ON d.cotizacion_id = co2.id JOIN productos pr ON pr.id = d.producto_id
                         WHERE l2.cliente_id = c.id AND co2.estado = 'ACEPTADA'), '{}') AS tiene
        FROM clientes c LEFT JOIN compras p ON p.cliente_id = c.id
        WHERE c.cancelado_en IS NULL
        GROUP BY c.id HAVING count(p.fecha) > 0`);
    return r.rows;
}

// Nombra cada grupo según su centro (en unidades reales): el de mayor monto es ALTO_VALOR,
// el de mayor recencia (más días sin comprar) EN_RIESGO, y de los otros dos el de más compras FRECUENTE.
function nombrarGrupos(centrosReales) {
    const idx = [0, 1, 2, 3];
    const alto = idx.reduce((a, b) => (centrosReales[b].monto > centrosReales[a].monto ? b : a));
    const resto1 = idx.filter(i => i !== alto);
    const riesgo = resto1.reduce((a, b) => (centrosReales[b].recencia > centrosReales[a].recencia ? b : a));
    const resto2 = resto1.filter(i => i !== riesgo);
    const frecuente = resto2.reduce((a, b) => (centrosReales[b].frecuencia > centrosReales[a].frecuencia ? b : a));
    const ocasional = resto2.find(i => i !== frecuente);
    return { [alto]: 'ALTO_VALOR', [riesgo]: 'EN_RIESGO', [frecuente]: 'FRECUENTE', [ocasional]: 'OCASIONAL' };
}

function sugerirModulo(segmento, tiene) {
    const t = new Set(tiene || []);
    const modulo = MODULOS.find(m => !t.has(m)) || null;
    return { modulo, descuento: modulo ? DESCUENTO[segmento] : null };
}

async function guardarSegmentos(filas, origen = 'API') {
    await transaccion(async (c) => {
        for (const f of filas) {
            await c.query(`INSERT INTO segmentos_cliente (cliente_id, segmento, cluster, recencia_dias, frecuencia, monto, modulo_sugerido, descuento_sugerido, origen, calculado_en)
                           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
                           ON CONFLICT (cliente_id) DO UPDATE SET segmento = $2, cluster = $3, recencia_dias = $4, frecuencia = $5, monto = $6,
                               modulo_sugerido = $7, descuento_sugerido = $8, origen = $9, calculado_en = now()`,
                [f.clienteId, f.segmento, f.cluster, f.recencia, f.frecuencia, f.monto, f.modulo, f.descuento, origen]);
            await c.query('UPDATE clientes SET segmento = $2 WHERE id = $1', [f.clienteId, NOMBRES[f.segmento].toUpperCase()]);
        }
    });
}

async function segmentarClientes() {
    const filas = await datosRfm();
    if (filas.length < 8) return { clientes: filas.length, grupos: 0 };
    // Variables: recencia, frecuencia y log(monto); se estandarizan (media 0, desviación 1)
    const crudo = filas.map(f => [f.recencia, f.frecuencia, Math.log1p(f.monto)]);
    const medias = [0, 1, 2].map(d => crudo.reduce((s, x) => s + x[d], 0) / crudo.length);
    const desv = [0, 1, 2].map(d => Math.sqrt(crudo.reduce((s, x) => s + (x[d] - medias[d]) ** 2, 0) / crudo.length) || 1);
    const X = crudo.map(x => x.map((v, d) => (v - medias[d]) / desv[d]));
    const { asig, inercia } = kmeans(X, K);
    const reales = Array.from({ length: K }, (_, j) => {
        const m = filas.filter((_, i) => asig[i] === j);
        const prom = (k) => m.reduce((s, f) => s + f[k], 0) / (m.length || 1);
        return { clientes: m.length, recencia: prom('recencia'), frecuencia: prom('frecuencia'), monto: prom('monto') };
    });
    const nombre = nombrarGrupos(reales);
    const resultado = filas.map((f, i) => {
        const segmento = nombre[asig[i]];
        const s = sugerirModulo(segmento, f.tiene);
        return { clienteId: f.id, segmento, cluster: asig[i], recencia: f.recencia, frecuencia: f.frecuencia, monto: Math.round(f.monto * 100) / 100, modulo: s.modulo, descuento: s.descuento };
    });
    await guardarSegmentos(resultado, 'API');
    const metricas = {
        k: K, inercia: Math.round(inercia * 100) / 100, silueta: Math.round(silueta(X, asig, K) * 1000) / 1000,
        grupos: Object.fromEntries(reales.map((g, j) => [nombre[j], {
            clientes: g.clientes, recenciaDias: Math.round(g.recencia), compras: Math.round(g.frecuencia * 10) / 10, montoPromedio: Math.round(g.monto)
        }]))
    };
    await query(`INSERT INTO modelos_ml (nombre, algoritmo, parametros, metricas, filas) VALUES ('KMEANS', $1, $2, $3, $4)
                 ON CONFLICT (nombre) DO UPDATE SET algoritmo = $1, parametros = $2, metricas = $3, filas = $4,
                 version = modelos_ml.version + 1, entrenado_en = now()`,
        ['K-means (k=4) sobre RFM estandarizado', JSON.stringify({ variables: ['recencia', 'frecuencia', 'log(monto)'], k: K, reinicios: 10 }),
            JSON.stringify(metricas), filas.length]);
    return { clientes: filas.length, ...metricas };
}

module.exports = { segmentarClientes, guardarSegmentos, sugerirModulo, kmeans, NOMBRES };
