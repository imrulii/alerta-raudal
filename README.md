# Raudales Alerta PY

Mapa de raudales para conductores en Gran Asunción: radar de lluvia, puntos críticos, reportes propios y alertas oficiales (DMH y SEN).

**Usarla:** https://imrulii.github.io/alerta-raudal/

Referencia informativa. No cruces calles con agua. Seguí las alertas oficiales.

## Probar en la PC

Doble clic en `Abrir AlertaRaudal.bat` (requiere Node.js), o:

```
node herramientas/serve.mjs . 8765
```

## Cómo funciona

- Reportes compartidos y en vivo con Supabase (esquema en `supabase/esquema.sql`). Sólo se comparte el punto del raudal, la nota y la hora.
- GitHub Actions (`.github/workflows/publicar.yml`) publica la app cada 30 minutos con el aviso vigente de la DMH (`aviso.json`).
- Pronóstico de las próximas 3 horas: [Open-Meteo](https://open-meteo.com/). Radar: [RainViewer](https://www.rainviewer.com/).
