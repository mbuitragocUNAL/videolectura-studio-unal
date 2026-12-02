# 2 · Preparar la lectura

[Video de este paso](https://youtu.be/jfDIFUssoig) · [← Instalar](1-instalar.md) · [Siguiente: voces y música →](3-voces-y-musica.md)

Preparar es decirle al estudio **qué parte del libro vas a leer**. Todo se elige
mirando las páginas: a la derecha se ven con las líneas que encontró el
análisis encima, y cada cambio se vuelve a analizar en uno o dos segundos.

## Si tu lectura ya está precargada

Las 32 lecturas del semestre de **Modelos Estocásticos y Simulación (MEXX)** ya
vienen en `lecturas/`, transcritas del documento del profesor en
[`cursos/MEXX.toml`](../cursos/MEXX.toml): páginas, dónde empieza y dónde termina
cada una, y lo que el documento pide además (voces distintas en un diálogo, una
nota obligatoria…), que el panel muestra arriba.

1. Guarda el libro en `libros/` con el nombre
   `Wilczek Frank - El Mundo Como Obra De Arte.pdf` (o elígelo en el paso 1 del panel).
2. En **Lecturas**, busca la tuya y pulsa **Preparar**.
3. Cambia el **grupo** por el tuyo (Datos del video), revisa figuras y citas, y
   pulsa **Guardar y preparar**.

Para otro curso, se transcribe su lista a `cursos/<CURSO>.toml` (ver
`cursos/MEXX.toml`) y `./estudio precargar cursos/<CURSO>.toml` crea sus lecturas.
Las que ya existen no se tocan, y una lectura preparada o con tomas nunca se reescribe.

## Una lectura nueva

En **Lecturas › Nueva lectura** (o «Preparar» en una que ya existe):

## Los pasos del panel

1. **Libro.** Elige uno del estante o pulsa **Subir un PDF**. Los libros quedan en
   `libros/`, fuera de git: cada quien tiene su copia.
2. **Páginas.** El índice del PDF lista los capítulos: un clic elige el capítulo
   y su título. También se pueden escribir las páginas (`207-218`, o `61-72, 446`
   si una lámina está al final del libro). Son páginas **del PDF**, no las impresas.
3. **Dónde empieza y dónde termina.** Dos campos, **Empieza** y **Termina**, con
   la línea y su página. Para cambiar uno: **Elegir en la página** y clic en la
   línea (Esc cancela), o el menú de secciones («al comienzo de una sección…»,
   «justo antes de una sección…»). En la página, las líneas llevan la marca
   «Empieza» y «Termina» en el margen, y lo que queda fuera se ve lavado.
4. **Figuras y láminas.** El estudio busca cada «Figura N» y «Lámina X» que el
   texto nombra, con su recorte, su página y cuántas veces se nombra. En cada una puedes:
   - quitarla, o corregir la página donde está;
   - apagar «fija donde la nombran» (2.f);
   - **fijarla en otro párrafo**: para los párrafos que hablan de una figura sin
     nombrarla («A la izquierda tenemos…»). Pulsa «Fijar en otro párrafo» y luego el párrafo.

   Debajo eliges cuántos segundos se queda una figura sin pie (2–3, lineamiento
   2.e) y qué parte de la pantalla ocupa la figura fija.
5. **Citas con voz sintética.** Arriba, las **sugeridas**: primero las citas en
   bloque (las que el libro imprime más pequeñas y entradas), con la página y
   el nombre de quien habla, sacado de la frase que las presenta («…la sabiduría
   del Eclesiastés:»); después las frases entre «…». **Agregar** las pasa a
   **Elegidas**, donde se corrige el personaje si hace falta. Para cualquier
   otro párrafo: clic en una línea de la página › **Es una cita**; para un
   fragmento, la vista **Texto**, seleccionarlo y agregarlo. Las voces se eligen
   aquí mismo: ver [Voces y música](3-voces-y-musica.md).
6. **Datos del video.** Curso, grupo, número de lectura y título. Abajo se ve el
   título de YouTube como queda (2.k: `ME01 Lectura 22 Belleza cuántica II: exuberancia`)
   y la **duración estimada** a tres velocidades de lectura, contra los 5–25 minutos.
7. **Música de fondo.** Opcional: ver [Voces y música](3-voces-y-musica.md).

Pulsa **Guardar y preparar**. El estudio escribe `lectura.toml`, recorta las
páginas, extrae las figuras con y sin pie, y compone el texto para el video.
Luego, **Grabar** abre la lectura en la consola.

## El texto compuesto

Al preparar, el estudio vuelve a componer tu pasaje con la letra del propio
libro (la extrae del PDF), al mismo tamaño, en dos columnas: una ancha para toda
la pantalla y una angosta para cuando hay una figura fija a la derecha. Así el
video cumple 2.c (el texto llena la pantalla) y 2.f (el texto no cambia de
tamaño junto a una figura). Las citas en bloque que el libro pone más pequeñas
y entradas salen igual: más pequeñas, entradas a ambos lados y separadas del
texto. No tienes que hacer nada: solo saber que el video no muestra las páginas
tal cual, sino el mismo texto sin cortes de página.

## `lectura.toml`

Es la fuente de todo: lo que eliges con clics se guarda ahí como texto del
libro (por ejemplo `desde = "El análisis de la materia"`), así que sigue valiendo
aunque cambies el rango de páginas. Se puede editar a mano y volver a preparar
con `./estudio preparar lecturas/22-…`.

En `[pantalla]`, `margen` es el espacio libre a cada lado del texto en el video,
en píxeles de 1920 (120 por defecto). Más margen deja la letra un poco más
pequeña; el texto sigue partiéndose en las mismas líneas.

## Antes de grabar, revisa

- [ ] El rango empieza y termina donde debe (el título de la sección incluido).
- [ ] Todas las figuras y láminas que el texto nombra aparecen, en su página.
- [ ] Las que tienen **texto dentro de la imagen** (rótulos, fórmulas): tendrás que leerlo después del pie (2.d).
- [ ] Cada cita tiene su personaje, y los párrafos que hablan de una figura sin nombrarla la tienen fija.
- [ ] La duración estimada queda entre 5 y 25 minutos.
