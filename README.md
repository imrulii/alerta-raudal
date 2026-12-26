# Raudales Alerta PY

Mapa de Paraguay con la lluvia en vivo y hacia dónde va, el nivel del río Paraguay, las zonas y calles afectadas por la crecida, el clima detallado, los puntos críticos de raudales y las alertas oficiales (DMH y SEN).

**Usarla:** https://imrulii.github.io/alerta-raudal/

Referencia informativa. No cruces calles con agua. Seguí las alertas oficiales.

## Probar en la PC

Doble clic en `Abrir AlertaRaudal.bat` (requiere Node.js), o:

```
node herramientas/rio-dmh.mjs rio.json
node herramientas/serve.mjs . 8765
```

## De dónde sale cada dato

| Dato | Fuente | Se actualiza |
|---|---|---|
| Lluvia y su movimiento | Radar de [RainViewer](https://www.rainviewer.com/). Los cuadros «Estimado» (+10 a +30 min) los calcula la app | Cada 5 min |
| Clima y tormentas | [Open-Meteo](https://open-meteo.com/), con ECMWF, GFS e ICON por separado | Cada 30 min |
| Nivel del río | [DMH](https://www.meteorologia.gov.py/nivel-rio/indexconvencional.php), una lectura por día, vía GitHub Actions (`rio.json`) | Al publicar |
| Agua desbordada | Satélite, [NASA GIBS](https://earthdata.nasa.gov/) (VIIRS, 9 días) | Diaria |
| Calles, rutas, ciudades y picos previstos | Prensa y organismos oficiales, en `datos/crecida.json` | **A mano** |
| Reportes | Quienes usan la app, con Supabase (`supabase/esquema.sql`) | En vivo |
| Aviso y pronóstico oficiales | DMH y SEN | Cada 15 min |

## Actualizar calles y zonas afectadas

Editar `datos/crecida.json` y abrir un pull request. Cada ítem necesita `fecha`, `fuente` y `url`; las coordenadas salen de OpenStreetMap (`"aprox": true` si el tramo no es exacto). Al bajar el agua hay que borrar lo que ya no corresponda: después de 3 días la app avisa que el dato «pudo haber cambiado», pero no lo quita sola.

## Licencias

Límites departamentales: [geoBoundaries](https://www.geoboundaries.org/) (CC BY 4.0). Tipografía: Barlow (OFL).
