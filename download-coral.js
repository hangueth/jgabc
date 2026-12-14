// Cantemus: the choir's list of ad libitum chants (branch lista-do-coral).
//
// Reads coral/lista-do-coral.csv (columns: nº;título;tipo;seção;id_gregobase;...) and
// coral/lista-do-coral.mychants (a My chants export), with the adjustments of coral/ajustes.json, downloads from GregoBase each chant
// that is not already among the official ad libitum chants (miscChants.js), treats it the
// way download-gabc.js treats the official ones, writes gabc/<id>.gabc and writes
// coralChants.js, which propers.html loads after miscChants.js to add them to the menus.
//
// Run with: node download-coral.js
// It only downloads the choir's chants (it does not touch the official ones), and only those
// it does not have yet; with --all it downloads them all again.
var https = require('https'),
    fs = require('fs'),
    gabc = require('./util.js');
const { cleanGregobaseGabc, moveStarsBeforeBars, resyllabifyLatin, accentFirstWord } = require('./gabc-latin-normalization');
const { accentLatinWord } = require('./gabc-latin-accents');
const { wrapRepeatCueInNlba } = require('./repeat-cue.js');

var url = id => `https://gregobase.net/chant/${id}/gabc?elem=1`;

// the official ad libitum chants
var official = {};
(function() {
  var miscChants;
  eval(fs.readFileSync('miscChants.js', 'utf8').replace(/^(\w+)\s*=/mg, 'var $1 ='));
  (function search(chants) {
    chants.forEach(c => c.children ? search(c.children) : (official[c.id] = c.name));
  })(miscChants);
})();

// the chants download-gabc.js already downloads for the propers (their files are the official ones:
// they go in the menu, but are not downloaded again)
var proper = {};
JSON.parse(fs.readFileSync('download-gabc.js', 'utf8').match(/^\s*ids = (\[.*\]),\s*$/m)[1]).forEach(id => proper[id] = true);

// the choir's list: the CSV first, then the chants of the .mychants file that are not in it
var list = [], seen = {}, noId = [];
fs.readFileSync('coral/lista-do-coral.csv', 'utf8').replace(/^﻿/, '').split(/\r?\n/).slice(1).forEach(line => {
  if(!line.trim()) return;
  var cols = line.split(';'), name = cols[1].trim(), id = cols[4].trim();
  if(!/^\d+$/.test(id)) return noId.push(name);
  if(!seen[id]) list.push(seen[id] = {id: Number(id), name});
});
var myChants = JSON.parse(fs.readFileSync('coral/lista-do-coral.mychants', 'utf8')).chants;
Object.keys(myChants).forEach(id => {
  if(!seen[id]) list.push(seen[id] = {id: Number(id), name: myChants[id].name});
});
// coral/ajustes.json: "nomes" gives a chant another name in the menu (e.g. to tell two versions apart),
// "omitir" leaves a chant out (e.g. a copy of another one)
var ajustes = JSON.parse(fs.readFileSync('coral/ajustes.json', 'utf8'));
list = list.filter(c => !(c.id in ajustes.omitir));
list.forEach(c => c.name = ajustes.nomes[c.id] || c.name);
var toAdd = list.filter(c => !(c.id in official)),
    toDownload = toAdd.filter(c => !(c.id in proper));
console.info(`${list.length} chants in the list: ${list.length - toAdd.length} already in the menus, ${toAdd.length} to add (${toAdd.length - toDownload.length} of them already in the app, in the propers).`);
if(noId.length) console.info(`Without a GregoBase ID (left out): ${noId.join('; ')}`);

// the same treatment download-gabc.js gives each chant
// (as new scores, they pass `issues`: doubtful words are noted, in coral/issues.txt, and left as they are)
var issues = {};
function treat(fileData, id) {
  var header = fileData.slice(0, fileData.indexOf('\n%%\n') + 4);
  // gregobase.net begins each file with a comment giving the chant's URL, gives every score annotations
  // and puts a space after each header's colon; the files keep the headers as the old site gave them
  // (as download-gabc.js does)
  fileData = header.replace(/^(?:%(?!%)|annotation:).*\n/gm, '').replace(/^([\w-]+): /gm, '$1:') + fileData.slice(header.length);
  header = fileData.slice(0, fileData.indexOf('\n%%\n') + 4);
  var content = fileData.slice(header.length);
  var h = gabc.getHeader(header);
  if(!h.name || !/\([cf]b?[1-4]\)/.test(content)) throw `${id}: not a GABC file`;
  content = moveStarsBeforeBars(cleanGregobaseGabc(content));
  content = resyllabifyLatin(content, { id, file: `gabc/${id}.gabc`, errors: [], sylReplacements: {}, issues: (issues[id] = []), accentWord: accentLatinWord }).content;
  content = content.replace(/^(\s*\([cf]b?[1-4]\)\s*([A-ZŒÆÁÉÍÓÚÝǼ]{3}[:,;!.]?\([^)]*\)\s+|[A-ZŒÆÁÉÍÓÚÝǼ]{2}(?:\([^)]*\))?|[A-ZŒÆÁÉÍÓÚÝǼ]\([^)]*\)))((?:[A-ZŒÆÁÉÍÓÚÝǼ]+[\.,;:]?\([^)]*\))*)/,
    (match, beginning, context, replacePart) => beginning + replacePart.replace(/([A-ZŒÆÁÉÍÓÚÝǼ]+[\.,;:]?)(\([^)]*\))/g, (whole, lyric, notes) => lyric.toLowerCase() + notes));
  content = content.replace(/^(\s*\([cf]b?[1-4]\)\s*[A-ZŒÆÁÉÍÓÚÝǼ])([A-ZŒÆÁÉÍÓÚÝǼa-zœæáéíóúýǽ]([a-zœæáéíóúýǽ](?=\([^)]*\)\s+))?)/,
    (match, beginning, replacePart) => beginning + replacePart.toUpperCase());
  content = accentFirstWord(content, accentLatinWord);
  content = wrapRepeatCueInNlba(content);
  return header + content;
}

function download(id) {
  return new Promise((resolve, reject) => {
    https.get(url(id), result => {
      if(result.statusCode != 200) return reject(`${id}: HTTP ${result.statusCode}`);
      var data = '';
      result.setEncoding('utf8');
      result.on('data', d => data += d);
      result.on('end', () => resolve(data));
      result.on('error', reject);
    }).on('error', reject);
  });
}

(async function() {
  var errors = [];
  for(var i = 0; i < toDownload.length; i += 5) {
    await Promise.all(toDownload.slice(i, i + 5).map(async chant => {
      if(fs.existsSync(`gabc/${chant.id}.gabc`) && !process.argv.includes('--all')) return;
      for(var attempt = 1; ; ++attempt) {
        try {
          var data = await download(chant.id);
          break;
        } catch(e) {
          if(attempt == 3) return errors.push(`${chant.id} (${chant.name}): ${e.code || e}`);
          await new Promise(r => setTimeout(r, 2000 * attempt));
        }
      }
      try {
        fs.writeFileSync(`gabc/${chant.id}.gabc`, treat(data, chant.id));
      } catch(e) {
        errors.push(`${chant.id} (${chant.name}): ${e}`);
      }
    }));
    process.stdout.write(`\r${Math.min(i + 5, toDownload.length)} / ${toDownload.length}`);
  }
  console.info('');
  var ok = toAdd.filter(c => fs.existsSync(`gabc/${c.id}.gabc`));
  ok.sort((a, b) => a.name.localeCompare(b.name));
  fs.writeFileSync('coralChants.js', `// Cantemus: the choir's ad libitum chants (generated by download-coral.js from coral/; do not edit by hand)
coralChants = ${JSON.stringify(ok.map(c => ({name: c.name, id: c.id})), null, 1)};
// they go in the ad libitum menus with the official ones, in alphabetical order
miscChants = miscChants.concat(coralChants).sort(function(a, b) {
  return a.name.localeCompare(b.name);
});
`);
  console.info(`coralChants.js: ${ok.length} chants.`);
  var issueLines = Object.keys(issues).filter(id => issues[id].length).sort((a, b) => a - b)
    .map(id => `${id}: ` + issues[id].map(i => `${i.word} (${i.problem || 'syllables ' + i.syllables.join('-')})`).join('; '));
  if(issueLines.length) {
    fs.writeFileSync('coral/issues.txt', issueLines.join('\n') + '\n');
    console.info(`${issueLines.length} chants with doubtful words: see coral/issues.txt`);
  }
  if(errors.length) console.info('Errors:\n' + errors.join('\n'));
})();
