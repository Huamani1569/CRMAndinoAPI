-- =====================================================================
-- Migración 008 · Semana 16 (opcional de la rúbrica: ML + Power BI)
--   · Segmentación de clientes con K-means (RFM): resultado guardado en una tabla
--     que leen las apps ("cliente de alto valor") y el reporte de Power BI.
--   · Venta cruzada por cliente: módulo sugerido y descuento según su segmento.
-- La API recalcula la tabla cada noche (ETL) y el notebook de Colab también puede escribirla.
-- =====================================================================
ALTER TABLE modelos_ml DROP CONSTRAINT IF EXISTS modelos_ml_nombre_check;
ALTER TABLE modelos_ml ADD CONSTRAINT modelos_ml_nombre_check
    CHECK (nombre IN ('LEAD_SCORING', 'CHURN', 'RFM', 'APRIORI', 'KMEANS'));

CREATE TABLE IF NOT EXISTS segmentos_cliente (
    cliente_id          INT           PRIMARY KEY REFERENCES clientes(id),
    segmento            VARCHAR(12)   NOT NULL CHECK (segmento IN ('ALTO_VALOR', 'FRECUENTE', 'OCASIONAL', 'EN_RIESGO')),
    cluster             SMALLINT      NOT NULL,
    recencia_dias       INT           NOT NULL,
    frecuencia          INT           NOT NULL,
    monto               NUMERIC(12,2) NOT NULL,
    modulo_sugerido     VARCHAR(12),                       -- venta cruzada (código de producto)
    descuento_sugerido  NUMERIC(5,2),
    origen              VARCHAR(10)   NOT NULL DEFAULT 'API' CHECK (origen IN ('API', 'COLAB')),
    calculado_en        TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_segmentos_segmento ON segmentos_cliente(segmento);
