// Endpoints de PRODUCTOS (catálogo de licencias, módulos y servicios)
//   GET    /api/productos                 catálogo activo (las tres apps lo guardan en Room)
//          ?todos=1                       supervisor: incluye los dados de baja
//   GET    /api/productos/:id/foto        foto del producto (image/jpeg, png o webp)
//   POST   /api/productos                 supervisor: crear
//   PUT    /api/productos/:id             supervisor: editar (también reactivar)
//   DELETE /api/productos/:id             supervisor: dar de baja (baja lógica: activo = false)
//   POST   /api/productos/:id/foto        supervisor: subir o cambiar la foto (máx. 3 MB)
const express = require('express');
const { query } = require('../db');
const { permitirRoles } = require('../middleware/auth');
const { ejecutarOperacion } = require('../operaciones');
const { ErrorHttp, ROL_SUPERVISOR } = require('../errores');

const router = express.Router();
router.param('id', (req, res, next, id) => {
    if (!/^\d+$/.test(id)) return res.status(404).json({ error: 'NO_ENCONTRADO', mensaje: 'Identificador no válido.' });
    next();
});

const CATEGORIAS = ['LICENCIA', 'MODULO', 'SERVICIO', 'CAPACITACION'];
const SELECT_PRODUCTO = `
    SELECT p.id, p.codigo, p.nombre, p.categoria, p.precio::float8 AS precio, p.margen_pct::float8 AS margen,
           p.descripcion, p.activo, p.actualizado_en,
           EXISTS (SELECT 1 FROM fotos_producto f WHERE f.producto_id = p.id) AS tiene_foto
    FROM productos p`;

function aDto(f) {
    return {
        id: f.id, codigo: f.codigo, nombre: f.nombre, categoria: f.categoria, precio: f.precio,
        margenPct: f.margen, descripcion: f.descripcion, activo: f.activo, actualizadoEn: f.actualizado_en,
        tieneFoto: f.tiene_foto, fotoUrl: f.tiene_foto ? `/api/productos/${f.id}/foto` : null
    };
}

// Valida y normaliza los datos que envía la app (crear y editar usan las mismas reglas)
function validar(body) {
    const codigo = String(body.codigo || '').trim().toUpperCase();
    const nombre = String(body.nombre || '').trim();
    const categoria = String(body.categoria || '').trim().toUpperCase();
    const precio = Number(body.precio);
    const margen = body.margenPct === undefined || body.margenPct === null ? 0 : Number(body.margenPct);
    const descripcion = String(body.descripcion || '').trim().slice(0, 300) || null;
    if (!/^[A-Z0-9-]{3,12}$/.test(codigo)) throw new ErrorHttp(422, 'CODIGO_INVALIDO', 'El código debe tener de 3 a 12 letras, números o guiones (ej. CHAT-01).');
    if (nombre.length < 3 || nombre.length > 120) throw new ErrorHttp(422, 'NOMBRE_INVALIDO', 'El nombre debe tener entre 3 y 120 caracteres.');
    if (!CATEGORIAS.includes(categoria)) throw new ErrorHttp(422, 'CATEGORIA_INVALIDA', 'La categoría debe ser licencia, módulo, servicio o capacitación.');
    if (!Number.isFinite(precio) || precio < 0 || precio > 999999) throw new ErrorHttp(422, 'PRECIO_INVALIDO', 'El precio debe ser un número entre 0 y 999 999.');
    if (!Number.isFinite(margen) || margen < 0 || margen > 100) throw new ErrorHttp(422, 'MARGEN_INVALIDO', 'El margen debe estar entre 0 y 100 %.');
    return { codigo, nombre, categoria, precio: Math.round(precio * 100) / 100, margen, descripcion };
}

// Convierte el error de código repetido de PostgreSQL en un mensaje claro
function codigoRepetido(e, codigo) {
    if (e && e.code === '23505') throw new ErrorHttp(409, 'CODIGO_DUPLICADO', `Ya existe un producto con el código ${codigo}.`);
    throw e;
}

// ---------------------------------------------------------------- consultas
router.get('/', async (req, res, next) => {
    try {
        const par = [];
        const cond = [];
        const todos = req.query.todos === '1' && req.usuario.rol === ROL_SUPERVISOR;
        if (!todos) cond.push('p.activo');
        if (req.query.categoria) { par.push(String(req.query.categoria)); cond.push(`p.categoria = $${par.length}`); }
        const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
        const r = await query(`${SELECT_PRODUCTO} ${where} ORDER BY p.activo DESC, p.categoria, p.nombre`, par);
        res.json({ servidorTiempo: new Date().toISOString(), total: r.rowCount, datos: r.rows.map(aDto) });
    } catch (error) {
        next(error);
    }
});

router.get('/:id/foto', async (req, res, next) => {
    try {
        const r = await query('SELECT tipo_mime, datos FROM fotos_producto WHERE producto_id = $1', [req.params.id]);
        if (!r.rowCount) return res.status(404).json({ error: 'SIN_FOTO', mensaje: 'Este producto no tiene foto.' });
        res.set('Content-Type', r.rows[0].tipo_mime).set('Cache-Control', 'no-cache').send(r.rows[0].datos);
    } catch (e) { next(e); }
});

// ---------------------------------------------------------------- crear, editar y dar de baja (supervisor)
router.post('/', permitirRoles(ROL_SUPERVISOR), (req, res, next) =>
    ejecutarOperacion(req, res, next, 'producto', 'CREAR', async (c) => {
        const d = validar(req.body);
        const r = await c.query(
            `INSERT INTO productos (codigo, nombre, categoria, precio, margen_pct, descripcion)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [d.codigo, d.nombre, d.categoria, d.precio, d.margen, d.descripcion]
        ).catch(e => codigoRepetido(e, d.codigo));
        const f = (await c.query(`${SELECT_PRODUCTO} WHERE p.id = $1`, [r.rows[0].id])).rows[0];
        return { status: 201, cuerpo: { dato: aDto(f) } };
    })
);

router.put('/:id', permitirRoles(ROL_SUPERVISOR), (req, res, next) =>
    ejecutarOperacion(req, res, next, 'producto', 'EDITAR', async (c) => {
        const d = validar(req.body);
        const activo = req.body.activo === undefined ? true : Boolean(req.body.activo);
        const r = await c.query(
            `UPDATE productos SET codigo = $2, nombre = $3, categoria = $4, precio = $5, margen_pct = $6,
                    descripcion = $7, activo = $8, actualizado_en = now()
             WHERE id = $1 RETURNING id`,
            [req.params.id, d.codigo, d.nombre, d.categoria, d.precio, d.margen, d.descripcion, activo]
        ).catch(e => codigoRepetido(e, d.codigo));
        if (!r.rowCount) throw new ErrorHttp(404, 'NO_ENCONTRADO', 'Producto no encontrado.');
        const f = (await c.query(`${SELECT_PRODUCTO} WHERE p.id = $1`, [req.params.id])).rows[0];
        return { status: 200, cuerpo: { dato: aDto(f) } };
    })
);

// Baja lógica: el producto ya figura en cotizaciones antiguas, por eso no se borra la fila.
router.delete('/:id', permitirRoles(ROL_SUPERVISOR), (req, res, next) =>
    ejecutarOperacion(req, res, next, 'producto', 'BAJA', async (c) => {
        const r = await c.query('UPDATE productos SET activo = FALSE, actualizado_en = now() WHERE id = $1 RETURNING id', [req.params.id]);
        if (!r.rowCount) throw new ErrorHttp(404, 'NO_ENCONTRADO', 'Producto no encontrado.');
        const f = (await c.query(`${SELECT_PRODUCTO} WHERE p.id = $1`, [req.params.id])).rows[0];
        return { status: 200, cuerpo: { dato: aDto(f) } };
    })
);

router.post('/:id/foto', permitirRoles(ROL_SUPERVISOR),
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '3mb' }),
    async (req, res, next) => {
        try {
            const tipo = (req.get('Content-Type') || '').split(';')[0];
            if (!Buffer.isBuffer(req.body) || !req.body.length) {
                return res.status(415).json({ error: 'FOTO_INVALIDA', mensaje: 'Envía la foto como image/jpeg, image/png o image/webp.' });
            }
            const p = await query('SELECT id FROM productos WHERE id = $1', [req.params.id]);
            if (!p.rowCount) return res.status(404).json({ error: 'NO_ENCONTRADO', mensaje: 'Producto no encontrado.' });
            await query(`INSERT INTO fotos_producto (producto_id, tipo_mime, datos) VALUES ($1, $2, $3)
                         ON CONFLICT (producto_id) DO UPDATE SET tipo_mime = $2, datos = $3, subida_en = now()`, [req.params.id, tipo, req.body]);
            await query('UPDATE productos SET actualizado_en = now() WHERE id = $1', [req.params.id]);
            res.json({ fotoUrl: `/api/productos/${req.params.id}/foto`, bytes: req.body.length });
        } catch (e) { next(e); }
    });

module.exports = router;
