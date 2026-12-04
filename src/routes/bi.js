// Datos para Power BI y para el notebook de Colab (solo lectura, datos de demostración ficticios).
//   GET  /api/bi                     lista de tablas
//   GET  /api/bi/ventas.csv          una fila por producto vendido (cotizaciones aceptadas)
//   GET  /api/bi/clientes.csv        clientes con RFM, puntajes de ML y segmento K-means
//   GET  /api/bi/tickets.csv         servicio al cliente (SLA, prioridad, CSAT)
//   GET  /api/bi/leads.csv           embudo comercial (canal, etapa, motivo de pérdida)
//   POST /api/bi/segmentos           supervisor: guarda la segmentación calculada en Colab
// No exponen correos, teléfonos ni RUC: Power BI y Colab los leen sin token.
const express = require('express');
const { query } = require('../db');
const { requiereSesion, permitirRoles } = require('../middleware/auth');
const { ErrorHttp, ROL_SUPERVISOR } = require('../errores');
const { guardarSegmentos, sugerirModulo } = require('../segmentacion');

const router = express.Router();

// Rubro = primera(s) palabra(s) de la razón social de los datos de demostración (ej. "Ferretería")
const RUBRO = `CASE WHEN c.razon_social ILIKE 'Servicios Técnicos%' THEN 'Servicios Técnicos' ELSE split_part(c.razon_social, ' ', 1) END`;

const TABLAS = {
    ventas: `
        SELECT to_char(co.respondida_en AT TIME ZONE 'America/Lima', 'YYYY-MM-DD') AS fecha,
               extract(year FROM co.respondida_en AT TIME ZONE 'America/Lima')::int AS anio,
               to_char(co.respondida_en AT TIME ZONE 'America/Lima', 'YYYY-MM') AS mes,
               co.numero AS cotizacion, c.id AS cliente_id, c.razon_social AS cliente, ${RUBRO} AS rubro, c.distrito,
               v.nombre AS vendedor, l.canal_origen AS canal, p.codigo AS producto_codigo, p.nombre AS producto, p.categoria,
               d.cantidad, d.precio_unit::float8 AS precio_unitario, co.descuento_pct::float8 AS descuento_pct,
               round(d.subtotal * (1 - co.descuento_pct / 100), 2)::float8 AS monto,
               round(d.subtotal * (1 - co.descuento_pct / 100) * p.margen_pct / 100, 2)::float8 AS margen,
               (co.pagada_en IS NOT NULL) AS pagada_qr
        FROM cotizaciones co JOIN leads l ON l.id = co.lead_id JOIN clientes c ON c.id = l.cliente_id
        JOIN usuarios v ON v.id = co.vendedor_id
        JOIN cotizacion_detalle d ON d.cotizacion_id = co.id JOIN productos p ON p.id = d.producto_id
        WHERE co.estado = 'ACEPTADA' AND NOT co.eliminado
        ORDER BY co.respondida_en`,
    clientes: `
        SELECT c.id AS cliente_id, c.razon_social AS cliente, ${RUBRO} AS rubro, c.distrito, v.nombre AS vendedor,
               to_char(c.fecha_alta, 'YYYY-MM-DD') AS fecha_alta, to_char(c.cancelado_en, 'YYYY-MM-DD') AS fecha_cancelacion,
               CASE WHEN c.cancelado_en IS NULL THEN 'Activo' ELSE 'Cancelado' END AS estado,
               c.puntaje_valor, round(c.prob_cancelacion * 100, 1)::float8 AS riesgo_cancelacion_pct, c.cltv::float8 AS cltv,
               COALESCE(s.recencia_dias, (SELECT CURRENT_DATE - max(co.respondida_en)::date FROM cotizaciones co JOIN leads l ON l.id = co.lead_id
                         WHERE l.cliente_id = c.id AND co.estado = 'ACEPTADA')) AS recencia_dias,
               COALESCE(s.frecuencia, (SELECT count(*) FROM cotizaciones co JOIN leads l ON l.id = co.lead_id WHERE l.cliente_id = c.id AND co.estado = 'ACEPTADA'))::int AS compras,
               COALESCE(s.monto, (SELECT sum(co.total) FROM cotizaciones co JOIN leads l ON l.id = co.lead_id WHERE l.cliente_id = c.id AND co.estado = 'ACEPTADA'), 0)::float8 AS monto_total,
               COALESCE(s.segmento, CASE WHEN c.cancelado_en IS NOT NULL THEN 'CANCELADO' ELSE 'SIN_SEGMENTO' END) AS segmento,
               s.cluster, s.modulo_sugerido, s.descuento_sugerido::float8 AS descuento_sugerido, s.origen AS origen_segmento,
               (SELECT count(*) FROM solicitudes_servicio t WHERE t.cliente_id = c.id)::int AS tickets,
               (SELECT round(avg(t.calificacion), 2) FROM solicitudes_servicio t WHERE t.cliente_id = c.id)::float8 AS csat,
               c.latitud::float8 AS latitud, c.longitud::float8 AS longitud
        FROM clientes c LEFT JOIN usuarios v ON v.id = c.vendedor_id LEFT JOIN segmentos_cliente s ON s.cliente_id = c.id
        ORDER BY c.id`,
    tickets: `
        SELECT t.numero, to_char(t.creado_en AT TIME ZONE 'America/Lima', 'YYYY-MM-DD') AS fecha,
               extract(year FROM t.creado_en AT TIME ZONE 'America/Lima')::int AS anio,
               to_char(t.creado_en AT TIME ZONE 'America/Lima', 'YYYY-MM') AS mes,
               extract(hour FROM t.creado_en AT TIME ZONE 'America/Lima')::int AS hora,
               c.id AS cliente_id, c.razon_social AS cliente, t.categoria, t.prioridad, t.estado, a.nombre AS agente,
               round(extract(epoch FROM (t.resuelta_en - t.creado_en)) / 3600, 2)::float8 AS horas_resolucion,
               CASE WHEN t.resuelta_en IS NULL THEN NULL WHEN t.resuelta_en <= t.sla_hasta THEN 'Sí' ELSE 'No' END AS cumplio_sla,
               t.calificacion
        FROM solicitudes_servicio t JOIN clientes c ON c.id = t.cliente_id LEFT JOIN usuarios a ON a.id = t.agente_id
        ORDER BY t.creado_en`,
    leads: `
        SELECT to_char(l.creado_en AT TIME ZONE 'America/Lima', 'YYYY-MM-DD') AS fecha_creacion,
               to_char(l.creado_en AT TIME ZONE 'America/Lima', 'YYYY-MM') AS mes,
               extract(year FROM l.creado_en AT TIME ZONE 'America/Lima')::int AS anio,
               l.etapa, CASE WHEN l.etapa IN ('GANADO','PERDIDO') THEN 'Cerrado' ELSE 'Abierto' END AS estado,
               l.canal_origen AS canal, v.nombre AS vendedor, l.valor_potencial::float8 AS valor_potencial,
               l.motivo_perdida, l.puntaje::int AS puntaje_ml
        FROM leads l JOIN usuarios v ON v.id = l.vendedor_id
        WHERE NOT l.eliminado
        ORDER BY l.creado_en`
};

function aCsv(filas) {
    if (!filas.length) return '';
    const cols = Object.keys(filas[0]);
    const celda = (v) => {
        if (v === null || v === undefined) return '';
        const s = Array.isArray(v) ? v.join('|') : String(v);
        return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return '﻿' + [cols.join(','), ...filas.map(f => cols.map(c => celda(f[c])).join(','))].join('\r\n') + '\r\n';
}

router.get('/', (req, res) => res.json({
    descripcion: 'Datos de demostración de CRM Andino para Power BI y Colab (CSV, UTF-8, separador coma).',
    tablas: Object.keys(TABLAS).map(t => ({ tabla: t, url: `/api/bi/${t}.csv` }))
}));

router.get('/:tabla.csv', async (req, res, next) => {
    try {
        const sql = TABLAS[req.params.tabla];
        if (!sql) return res.status(404).json({ error: 'NO_EXISTE', mensaje: 'Tablas: ' + Object.keys(TABLAS).join(', ') });
        const r = await query(sql);
        res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', `inline; filename="${req.params.tabla}.csv"`).send(aCsv(r.rows));
    } catch (e) { next(e); }
});

// El notebook de Colab envía su segmentación: [{clienteId, segmento, cluster, recencia, frecuencia, monto}]
router.post('/segmentos', requiereSesion, permitirRoles(ROL_SUPERVISOR), async (req, res, next) => {
    try {
        const lista = Array.isArray(req.body.segmentos) ? req.body.segmentos : [];
        const validos = ['ALTO_VALOR', 'FRECUENTE', 'OCASIONAL', 'EN_RIESGO'];
        if (!lista.length || lista.some(s => !Number.isInteger(s.clienteId) || !validos.includes(s.segmento))) {
            throw new ErrorHttp(422, 'SEGMENTOS_INVALIDOS', `Envía segmentos: [{clienteId, segmento (${validos.join(', ')}), cluster, recencia, frecuencia, monto}]`);
        }
        const ids = lista.map(s => s.clienteId);
        const tiene = await query(`SELECT l.cliente_id, array_agg(DISTINCT p.codigo) AS tiene FROM cotizaciones co JOIN leads l ON l.id = co.lead_id
                                   JOIN cotizacion_detalle d ON d.cotizacion_id = co.id JOIN productos p ON p.id = d.producto_id
                                   WHERE co.estado = 'ACEPTADA' AND l.cliente_id = ANY($1) GROUP BY l.cliente_id`, [ids]);
        const mapa = Object.fromEntries(tiene.rows.map(f => [f.cliente_id, f.tiene]));
        const existen = new Set((await query('SELECT id FROM clientes WHERE id = ANY($1)', [ids])).rows.map(f => f.id));
        const filas = lista.filter(s => existen.has(s.clienteId)).map(s => {
            const sug = sugerirModulo(s.segmento, mapa[s.clienteId]);
            return { clienteId: s.clienteId, segmento: s.segmento, cluster: Number(s.cluster) || 0, recencia: Math.round(Number(s.recencia) || 0),
                frecuencia: Math.round(Number(s.frecuencia) || 0), monto: Number(s.monto) || 0, modulo: sug.modulo, descuento: sug.descuento };
        });
        await guardarSegmentos(filas, 'COLAB');
        res.json({ guardados: filas.length });
    } catch (e) { next(e); }
});

module.exports = router;
