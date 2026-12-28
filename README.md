# Raudales Alerta PY

Mapa de Paraguay con la lluvia en vivo y hacia dónde va, el nivel del río Paraguay, las zonas y calles afectadas por la crecida, el clima detallado, los puntos críticos de raudales y las alertas oficiales (DMH y SEN).

**Usarla:** https://imrulii.github.io/alerta-raudal/

Referencia informativa. No cruces calles con agua. Seguí las alertas oficiales.

## Probar en la PC

Doble clic en `Abrir AlertaRaudal.bat` (requiere Node.js), o:

```
node herramientas/rio-dmh.mjs rio.json
node herramientas/inundacion-sat.mjs inundacion.json
node herramientas/noticias.mjs noticias.json
node herramientas/serve.mjs . 8765
```

## De dónde sale cada dato

| Dato | Fuente | Se actualiza |
|---|---|---|
| Lluvia y su movimiento | Radar de [RainViewer](https://www.rainviewer.com/). Los cuadros «Estimado» (+10 a +30 min) los calcula la app | Cada 5 min |
| Clima y tormentas | [Open-Meteo](https://open-meteo.com/), con ECMWF, GFS e ICON por separado | Cada 30 min |
| Nivel de los ríos Paraguay, Paraná, Pilcomayo y Tebicuary | [DMH](https://www.meteorologia.gov.py/nivel-rio/indexconvencional.php), una lectura por día, vía GitHub Actions (`rio.json`) | Cada 4 a 7 h |
| Pronóstico del río a 7 días, en 9 puertos | Boletín en PDF de la DMH, experimental, leído por `herramientas/boletin-rio.mjs` | Cada 4 a 7 h, si hay uno nuevo |
| Agua cerca de 241 ciudades | Medida en la misma capa de la NASA, vía GitHub Actions (`inundacion.json`) | Cada 4 a 7 h; imágenes diarias |
| Noticias de la crecida | Titulares de ABC Color, La Nación, ADN Digital, Municipalidad de Asunción y MOPC, elegidos por palabras y sin verificar (`noticias.json`) | Cada 4 a 7 h |
| Agua desbordada | Satélite, [NASA GIBS](https://earthdata.nasa.gov/) (VIIRS, 9 días) | Diaria |
| Calles, rutas, ciudades y récords anteriores del río | Prensa y organismos oficiales, en `datos/crecida.json` | **A mano** |
| Reportes | Quienes usan la app, con Supabase (`supabase/esquema.sql`) | En vivo |
| Puntos críticos y vados | Prensa, municipios y OpenStreetMap | **A mano** |
| Aviso de la DMH | Función de Supabase (`supabase/functions/aviso-dmh`), con respaldo en GitHub Actions | Cada 10 min |
| Pronóstico y publicaciones oficiales | DMH y SEN | Cada 15 min |

### Control de los niveles

En cada actualización se compara el nivel de la tabla de la DMH con el de su boletín del mismo día, y la categoría publicada con los umbrales. Si algo no coincide, la app lo avisa en «Río» y GitHub Actions deja una advertencia. Un pronóstico de más de 4 días no se muestra.

Cada dato lleva una etiqueta de origen: Oficial, Prensa, Estimado o Usuarios. En `datos/crecida.json`, `"oficial": true` marca los que enlazan a un organismo público; el resto sale como «Prensa».

### Tráfico

La app suma visitas, tipo de equipo y secciones abiertas como totales por hora, sin identificador, IP ni ubicación. Sólo cuenta en la web publicada. El público no puede leerlo: se ve en el panel de Supabase, SQL Editor, con `select * from trafico_diario;`. Los números son aproximados: cualquiera podría inflarlos, con un tope de 600 por minuto.

## Actualizar calles y zonas afectadas

Editar `datos/crecida.json` y abrir un pull request. Cada ítem necesita `fecha`, `fuente` y `url`; las coordenadas salen de OpenStreetMap (`"aprox": true` si el tramo no es exacto). Después de 5 días sin una fecha más nueva, un corte pasa solo a «sin confirmar» (gris en el mapa). No se borra solo, porque la calle podría seguir cortada: al bajar el agua hay que quitarlo a mano.

## Si hay un ataque de reportes falsos

En Supabase, SQL Editor:

```sql
update ajustes set reportes_activos = false;  -- pausa reportes y votos
delete from reports;                          -- borra todos los reportes
update ajustes set reportes_activos = true;   -- reactiva
```

El resto de la app sigue funcionando. Los límites están explicados en `supabase/esquema.sql`.

## Licencias

Límites departamentales: [geoBoundaries](https://www.geoboundaries.org/) (CC BY 4.0). Tipografía: Barlow (OFL).
