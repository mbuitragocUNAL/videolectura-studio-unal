"""Novedades de diciembre de 2026: lo que cambió en el estudio, en dos minutos y medio.

    preparar/.venv/bin/python guia/narrar.py generar --motor elevenlabs --carpeta guia/novedades
    node guia/herramientas/capturas-novedades.mjs
    python3 guia/novedades/video.py && (cd guia/novedades/video && npx hyperframes render -o ../novedades.mp4)

Las capturas (guia/compartido/capturas/nov-*.png, fuera de git) salen de una
copia de la lectura 22. Los enfoques están en píxeles de esas capturas.
"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from hf import Video  # noqa: E402

AQUI = Path(__file__).resolve().parent
ENTERA = (960, 540, 1244 / 1920)
v = Video(AQUI, "novedades", "Videolectura Studio · Novedades")

v.portada(1, "Novedades", "Lo que cambió a partir de lo que reportaron ustedes y el profesor.",
          kicker="DICIEMBRE DE 2026")

v.terminal(2, "ACTUALIZAR", "Dos órdenes", [
    ("$ ", "git pull", "git"),
    ("$ ", "./estudio abrir lecturas/tu-lectura", "abrir"),
], chips=[("La imagen se reconstruye sola", "imagen"), ("Tus tomas quedan como estaban", "tomas")])

v.captura(3, "EL TEXTO EN EL VIDEO", "Más parecido al libro", [
    # Enteras: un acercamiento corta las líneas del texto por los lados.
    ("nov-citas-antes", [(0, *ENTERA)]),
    ("nov-citas-despues", [("pequeñas", *ENTERA)]),
], lado=("rotulos", [("", "Citas en bloque, como en el libro", "citas"),
                     ("", "Más pequeñas y sangradas", "pequeñas"),
                     ("", "Márgenes de 60 a 120 px", "márgenes")]))

v.captura(4, "EL SONIDO", "Saturar ya no pasa en silencio", [
    ("nov-sonido-onda", [(0, *ENTERA)]),
    ("nov-sonido-medidor", [("medidor", 960, 540, 1.3)]),
], lado=("rotulos", [("", "53 de 74 tomas saturaban", "mitad"),
                     ("", "El medidor avisa al momento", "avisa"),
                     ("", "La toma queda marcada", "marca")]))

v.captura(5, "GRABAR", "Una sola ventana", [
    ("nov-grabar", [(0, *ENTERA)]),
    ("nov-modo-lectura", [("modo", *ENTERA), ("pie", 960, 470, 1.0)]),
], lado=("rotulos", [("", "Modo lectura, en letra grande", "modo"),
                     ("", "Avanza con tu voz", "avanza"),
                     ("", "El pie, donde se lee", "pie"),
                     ("", "Abre donde ibas", "consola")]))

v.captura(6, "MONTAR", "Una línea de tiempo, un reproductor", [
    ("nov-montar", [(0, *ENTERA), ("línea", 960, 200, 1.0), ("Revisar", 1650, 330, 1.5)]),
], lado=("rotulos", [("", "Una sola línea de tiempo", "línea"),
                     ("", "Sigue de toma en toma", "pasa"),
                     ("", "Revisar: lo que conviene oír", "Revisar")]))

v.captura(7, "EDITAR POR PALABRAS", "La toma, como texto", [
    ("nov-montar", [(0, 800, 380, 1.0), ("dijiste", 430, 360, 1.7)]),
    ("nov-palabras-salta", [("saltaste", 790, 364, 1.1)]),
], lado=("rotulos", [("", "Whisper escucha cada toma", "Whisper"),
                     ("", "Clic: ir a esa palabra", "clic"),
                     ("", "Arrastrar y X: cortar", "Arrastras"),
                     ("", "«cortar» en lo repetido", "dijiste"),
                     ("", "Lo saltado, en rojo", "saltaste")]))

v.captura(8, "RENDERIZAR", "Dice la verdad", [
    ("nov-render", [(0, *ENTERA), ("desactualizado", 1650, 330, 1.4)]),
    ("nov-render-video", [("terminar", *ENTERA)]),
], lado=("rotulos", [("", "Avisa si quedó desactualizado", "desactualizado"),
                     ("", "La barra, en todas las etapas", "barra"),
                     ("", "El video se ve ahí mismo", "terminar")]))

v.captura(9, "ENTREGAR", "Título, descripción y miniatura", [
    ("nov-entregar", [(0, *ENTERA), ("capítulos", 640, 560, 1.0)]),
    ("nov-miniatura", [("miniatura", 1725, 840, 1.6)]),
], lado=("rotulos", [("", "El título, para copiar", "título"),
                     ("", "Capítulos y créditos", "capítulos"),
                     ("", "[corchetes]: lo que sabes tú", "corchetes"),
                     ("", "La miniatura", "miniatura")]))

v.cierre(10, "¿ALGO FALLA? AYUDA › REPORTAR UN PROBLEMA",
         "El registro completo, con el antes y el después, va en el correo")
v.escribir()
