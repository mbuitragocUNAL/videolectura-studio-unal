# 5 · Montar y renderizar

[Video de este paso](https://youtu.be/7YBjXaY3VPY) · [← Grabar](4-grabar.md) · [Siguiente: entregar →](6-entregar.md)

## El montaje (opcional)

En la consola, el paso **2 · Montar** edita una toma a la vez. Casi nunca hace falta: el
render ya recorta los silencios. Sirve para quitar un tropiezo sin volver a
grabar el párrafo.

- **Se ve entero:** arriba, el montaje completo, una toma por bloque, en el
  orden del pasaje. Un clic en un bloque abre esa toma en ese punto. Una raya
  roja encima de un bloque marca algo que revisar; una raya roja vertical, un
  párrafo sin grabar.
- **Se ve como el video:** a la izquierda, el cuadro que mostrará el video en
  ese párrafo (el mismo de Grabar), y al lado la línea que estás oyendo.
- **Se oye:** el reproductor salta lo cortado y, al terminar una toma, sigue
  con la siguiente, así que lo que suena es lo que quedará.
- **Se lee:** debajo, las palabras que Whisper oyó en la toma, con la que
  suena resaltada. Un clic en una palabra va ahí; arrastrar sobre varias (o
  clic y `shift`+clic) las selecciona, y `X` las corta. Lo cortado sale
  tachado. Las palabras subrayadas no están en el texto (casi siempre es
  Whisper oyendo mal un nombre). Si dijiste una frase dos veces, aparece
  **cortar** delante de la primera. El texto que no se oye aparece entre ⟨ ⟩:
  en rojo si no hubo tiempo de decirlo, en gris si Whisper simplemente no lo
  oyó. Las palabras llegan cuando renderizas; para tenerlas antes, **Escucharla
  con Whisper** (una toma) o **Escucharlas** en Revisar (todas las del video).
  Whisper tarda unos segundos por minuto de voz.
- **Revisar:** el panel de la derecha lista los párrafos sin grabar y las
  tomas que conviene oír: las que **saturan**, las que parecen
  **incompletas**, las mucho más **lentas** o **rápidas** que tus otras tomas,
  y las que quedaron **sin cita** o sin decir el nombre antes de ella. En las
  tomas que Whisper ya oyó, también las que **repiten** una frase, las que
  **saltan texto** y los cortes que quitan texto que no se dice en otra parte.
  Montar abre en la primera. Un clic en un párrafo sin grabar te lleva a Grabar.
- **Tomas de este párrafo:** las demás tomas del mismo párrafo, para oírlas,
  usar otra o borrarla. **Descartar** borra la toma abierta, y pregunta antes.
- **Propuestas:** el estudio marca dónde probablemente sobra algo: las
  **relecturas** (cuando volviste atrás o repetiste una frase) y los
  **silencios** largos. Nunca las aplica solo: `Tab` las recorre, `Enter` acepta la marcada.

| Tecla | |
|---|---|
| `espacio` | reproducir / pausar (sigue con la toma siguiente) |
| `↑` `↓` | la toma anterior / siguiente (con `shift`, la siguiente por revisar) |
| `←` `→` | mover el cursor 1 s (con `shift`, 0,1 s) |
| `I` / `O` | marcar entrada y salida |
| `X` | cortar la selección |
| `Z` | deshacer el último corte |
| `E` / `F` | acercar a la selección / ver la toma entera |
| `Tab` / `Enter` | recorrer las propuestas / aceptar la marcada |

Un corte que se tragaría una cita se rechaza: ese silencio es donde suena la cita.

## El render

En el paso **3 · Renderizar**, arriba está lo que entra al video: párrafos
grabados, **cuánto durará el video** (ya con las pausas acortadas), citas que
suenan y cuántas cosas hay por revisar. Debajo, **Antes de renderizar**: los
párrafos sin grabar, la duración frente a los 5–25 minutos y las mismas tomas
que marca Montar en Revisar, cada una a un clic de la toma. Si hay tomas que
Whisper todavía no oyó, te dice cuánto tardará el render en escucharlas.

**Renderizar video** lo arranca; la barra avanza por todas las etapas
(escuchar, medir el volumen, las tomas, empalmar, la música) y la consola sigue
usable mientras tanto. El estudio guarda con qué tomas se hizo cada video: si
después cambias una toma, un corte o la preparación, el video aparece como
**desactualizado** (también en el paso de arriba) hasta que vuelvas a
renderizar.

Al terminar, el video se **mira ahí mismo**, con botones para saltar a cada
sección y la lista de abajo para marcar lo que ya revisaste. Más abajo,
**Entregar**: el título para copiar, la descripción para YouTube (ver [la
descripción](6-entregar.md#la-descripción)) y la miniatura.

Lo que hace, en orden:

1. **Escucha cada toma** con Whisper (la primera vez descarga el modelo, ~500 MB; después cada toma se transcribe una sola vez).
2. **Recorta las pausas**: medio segundo entre párrafos, y ninguna pausa dentro de una toma de más de 0,7 s.
3. **Iguala el volumen** de todas las tomas (−16 LUFS).
4. **Compone la imagen**: el texto corre con tu voz, la línea que lees a la misma altura; cada figura aparece con su pie al leerlo, se queda 2 s y vuelve con flecha; la figura fija a la derecha con el texto angosto al mismo tamaño.
5. **Mezcla** las citas en el instante en que pulsaste `N`, y la música de fondo.

Queda en `lecturas/<tu-lectura>/estudio/output/final.mp4`, en 1080p. Una
lectura de 18 minutos tarda unos 3 a 5 minutos (más la primera vez, por las
transcripciones).

## Revisa el video antes de entregar

- [ ] Cada figura aparece **mientras** lees su pie, no después.
- [ ] Al volver de una figura, la flecha señala la línea donde sigues.
- [ ] Las figuras con texto dentro: lo leíste después del pie.
- [ ] Las citas suenan con su voz, en su lugar, y no se cortan.
- [ ] No hay frases cortadas ni repetidas entre una toma y la siguiente.
- [ ] La música se oye detrás de tu voz, sin taparla.
- [ ] Dura entre 5 y 25 minutos.

Si algo falla, corrige y vuelve a renderizar: lo que ya se transcribió no se
vuelve a transcribir. Si una figura aparece tarde o temprano, revisa que la toma
se oiga bien desde el primer segundo; si un párrafo suena mal, grábalo otra vez.
