// Construit demo/index.html (page autonome) en y intégrant le moteur
import { readFileSync, writeFileSync } from 'node:fs';
const moteur = readFileSync(new URL('../src/moteur.js', import.meta.url), 'utf8').replace(/^export /gm, '');
const tpl = readFileSync(new URL('../demo/demo.template.html', import.meta.url), 'utf8');
writeFileSync(new URL('../demo/index.html', import.meta.url), tpl.replace('/*MOTEUR*/', () => moteur));
console.log('demo/index.html généré');
