-- =====================================================================
-- Migración 006 · Semana 16 (rúbrica final)
--   · CRUD de productos con foto desde la App Supervisor (administrador)
--   · Pago con QR de la cotización aceptada desde el Portal del cliente
--   · Nuevos módulos del catálogo sugeridos por el docente (chatbot y web)
-- =====================================================================

-- Productos: descripción y fecha de última modificación
ALTER TABLE productos ADD COLUMN IF NOT EXISTS descripcion    VARCHAR(300);
ALTER TABLE productos ADD COLUMN IF NOT EXISTS actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now();

-- Foto del producto. Se guarda en la base (BYTEA) porque Render no tiene disco
-- permanente: así la foto no se pierde cuando el servidor se reinicia.
CREATE TABLE IF NOT EXISTS fotos_producto (
    producto_id  INT          PRIMARY KEY REFERENCES productos(id),
    tipo_mime    VARCHAR(30)  NOT NULL CHECK (tipo_mime IN ('image/jpeg', 'image/png', 'image/webp')),
    datos        BYTEA        NOT NULL CHECK (octet_length(datos) <= 3 * 1024 * 1024),
    subida_en    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- Pago de la cotización aceptada (pago QR simulado tipo Yape / Plin).
-- El estado sigue siendo ACEPTADA (la analítica de ventas lo usa); pagada_en marca el pago.
ALTER TABLE cotizaciones ADD COLUMN IF NOT EXISTS pagada_en   TIMESTAMPTZ;
ALTER TABLE cotizaciones ADD COLUMN IF NOT EXISTS pago_codigo VARCHAR(20);
ALTER TABLE cotizaciones ADD COLUMN IF NOT EXISTS pago_metodo VARCHAR(10);
DO $$ BEGIN
    ALTER TABLE cotizaciones ADD CONSTRAINT cot_pago_check
        CHECK (pagada_en IS NULL OR (estado = 'ACEPTADA' AND pago_codigo IS NOT NULL AND pago_metodo IN ('YAPE', 'PLIN')));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Nuevos módulos que la empresa ofrece en venta cruzada
INSERT INTO productos (codigo, nombre, categoria, precio, margen_pct, descripcion) VALUES
  ('CHAT-01', 'Chatbot de atención (WhatsApp y web)', 'MODULO',   1490.00, 65, 'Responde consultas de los clientes las 24 horas y deriva al asesor.'),
  ('WEB-01',  'Página web / tienda online',           'SERVICIO', 2490.00, 50, 'Página web con catálogo y pedidos en línea, conectada al CRM.')
ON CONFLICT (codigo) DO NOTHING;
