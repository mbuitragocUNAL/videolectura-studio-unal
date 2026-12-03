// Capturas de la consola para el video de novedades, a 1920×1080.
//
//   node guia/herramientas/capturas-novedades.mjs [nombre …]
//
// Escribe guia/compartido/capturas/nov-*.png. Necesita la consola en
// :3301 sobre una copia de la lectura 22 con sus tomas, transcripciones y un
// render (la de prueba del estudio), en tema oscuro como el resto de la guía.
import puppeteer from "puppeteer-core";
import { mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const consola = "http://localhost:3301";
const salida = join(dirname(fileURLToPath(import.meta.url)), "..", "compartido", "capturas");
mkdirSync(salida, { recursive: true });

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
/** Baja hasta el primer encabezado o botón que diga `texto`. */
const bajar = (texto) => async (p) => {
  await p.evaluate((t) => {
    const e = [...document.querySelectorAll("h2, h3, button, span, div")].find((x) => x.textContent.trim().startsWith(t));
    e?.scrollIntoView({ block: "start" });
  }, texto);
  await esperar(1200);
};
const tecla = (...teclas) => async (p) => {
  for (const k of teclas) {
    if (k.includes("+")) {
      const [mod, key] = k.split("+");
      await p.keyboard.down(mod);
      await p.keyboard.press(key);
      await p.keyboard.up(mod);
    } else await p.keyboard.press(k);
    await esperar(700);
  }
  await esperar(1200);
};

// Cada toma: la página, cuánto esperar y qué hacer antes de capturar.
const tomas = [
  { nombre: "nov-grabar", url: `${consola}/`, espera: 5000 },
  // El modo lectura en el párrafo de Harold Kroto: su pie se lee dentro.
  { nombre: "nov-modo-lectura", url: `${consola}/`, espera: 5000, antes: tecla("f", "PageUp") },
  // Montar abre en la primera toma por revisar: la del ¶8, con una frase dicha dos veces.
  { nombre: "nov-montar", url: `${consola}/?scope=montaje`, espera: 7000 },
  // Mayús+↓: la siguiente por revisar, la del ¶12, con un pedazo saltado.
  { nombre: "nov-palabras-salta", url: `${consola}/?scope=montaje`, espera: 7000, antes: tecla("Shift+ArrowDown") },
  { nombre: "nov-render", url: `${consola}/?scope=render`, espera: 9000 },
  { nombre: "nov-render-video", url: `${consola}/?scope=render`, espera: 9000, antes: bajar("Mira el video") },
  { nombre: "nov-entregar", url: `${consola}/?scope=render`, espera: 9000, antes: bajar("Entregar") },
  { nombre: "nov-miniatura", url: `${consola}/?scope=render`, espera: 9000, antes: bajar("3 · La miniatura") },
];

const raiz = join(homedir(), ".cache", "puppeteer", "chrome-headless-shell");
const version = readdirSync(raiz).sort().at(-1);
const chrome = join(raiz, version, "chrome-headless-shell-mac-arm64", "chrome-headless-shell");
const navegador = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--hide-scrollbars"] });
const solo = process.argv.slice(2);

for (const t of tomas) {
  if (solo.length && !solo.includes(t.nombre)) continue;
  const pagina = await navegador.newPage();
  await pagina.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  await pagina.goto(t.url, { waitUntil: "networkidle0" });
  await esperar(t.espera);
  if (t.antes) await t.antes(pagina);
  await pagina.screenshot({ path: join(salida, `${t.nombre}.png`) });
  console.log(`  ${t.nombre}.png`);
  await pagina.close();
}
await navegador.close();
