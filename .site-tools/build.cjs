const fs = require('node:fs');
const icons = require('simple-icons');
process.chdir(__dirname);
const dir = '../website/assets/';
fs.mkdirSync(dir, { recursive:true });
for(const [name, file] of Object.entries({
  '@fontsource-variable/manrope':'manrope-latin-wght-normal.woff2',
  '@fontsource/instrument-serif':'instrument-serif-latin-400-italic.woff2'
})){
  const src = 'node_modules/'+name+'/';
  fs.copyFileSync(src+'files/'+file, dir+file);
  fs.copyFileSync(src+'LICENSE',dir+name.split('/')[1]+'-license.txt');
}
for(const name of ['Youtube','Instagram','Tiktok','Vimeo','Twitch','Soundcloud','X']){
  const svg = icons['si'+name].svg.replace('<svg ', '<svg fill="#d5d3e2" ');
  fs.writeFileSync(dir+name+'.svg',svg);
}
fs.copyFileSync('node_modules/three/LICENSE',dir+'three-license.txt');
require('esbuild').buildSync({entryPoints:['scene.js'], bundle:true, format:'iife', outfile:dir+'sculpture.js', minify:true, legalComments:'none'});
