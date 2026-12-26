import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { previousVersion } from './channels.mjs';
import { resolve, join } from 'node:path';

const [target, explicitReceipt] = process.argv.slice(2);
function baseline(version) {
  const tags = execFileSync('git', ['tag', '--list', 'v*'], { encoding: 'utf8' });
  const prior = previousVersion(version, tags.trim().split(/\r?\n/));
  const path = prior && join('artifacts/release', prior, 'release-manifest.json');
  return path && existsSync(path) ? path : undefined;
}
if (!target) throw Error('Usage: compact-installer.mjs <release build directory> [previous release-manifest.json]');
const root = resolve(target);
const version = JSON.parse(readFileSync('package.json')).version;
const compiled = join(root, 'nsis/x64');
const output = join(root, 'bundle/nsis');
const name = `DiscAtelier_${version}_x64-update.exe`;
const rendered = readFileSync(join(compiled, 'installer.nsi'), 'utf8');
if (!rendered.includes(`!define VERSION "${version}"`)) throw Error('The NSIS project belongs to another release');
const sources = new Map(['mpv', 'netease-runtime', 'vlc', 'whisper', 'jre'].map(name => [name, new Map()]));
const fileLine = /^\s*File \/a "\/oname=([^"]+)" "([^"]+)"\s*$/;
const lines = rendered.split(/\r?\n/);
function resource(line) {
  const match = fileLine.exec(line);
  if (!match) return;
  const [group, ...parts] = match[1].split('\\');
  // These two VLC destinations are also supplied by the separate aacs resource.
  // Keep them in the installer when Tauri emits them as explicit file entries.
  if (group === 'vlc' && parts.length === 1 && ['libaacs.dll', 'libbdplus.dll'].includes(parts[0])) return;
  if (sources.has(group)) return { group, name: parts.join('/'), source: match[2] };
}
for (const line of lines) {
  const entry = resource(line);
  if (entry) sources.get(entry.group).set(entry.name, entry.source);
}
const components = {};
for (const [group, files] of sources) {
  if (!files.size) throw Error(`No bundled files for ${group}`);
  const hash = createHash('sha256');
  for (const key of [...files.keys()].sort((a,b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))) {
    hash.update(key).update(Buffer.from([0])).update(createHash('sha256').update(readFileSync(files.get(key))).digest());
  }
  components[group] = hash.digest('hex');
}
const previousReceipt = explicitReceipt || baseline(version);
const previous = previousReceipt && JSON.parse(readFileSync(previousReceipt, 'utf8').replace(/^\uFEFF/, '')).components;
const requires = Object.fromEntries(Object.entries(components).filter(([group, digest]) => !previous || previous[group] === digest));
mkdirSync(output, { recursive: true });
writeFileSync(join(output, 'components.json'), JSON.stringify({ components, requires }, null, 2));
if (!Object.keys(requires).length) { console.log('All runtime components changed; use the complete installer.'); process.exit(0); }
// Tauri restores the unpatched executable after bundling. Use the exact
// executable shipped in the full installer, including its NSIS type marker.
const mainBinary = /^!define MAINBINARYNAME "([^"\\/]+)"\r?$/m.exec(rendered);
if (!mainBinary) throw Error('Missing main executable name in the NSIS project');
const executableName = mainBinary[1] + '.exe';
const fullInstaller = join(output, `DiscAtelier_${version}_x64-setup.exe`);
const executable = execFileSync(process.env.DISCATELIER_7ZIP || '7z.exe',
  ['e', '-so', '-bd', fullInstaller, executableName], { maxBuffer: 256 * 1024 * 1024 });
if (executable.toString('ascii', 0, 2) !== 'MZ') throw Error('Cannot extract the full installer executable');
const mainDir = join(compiled, 'compact-main');
mkdirSync(mainDir, { recursive: true });
const mainPath = join(mainDir, executableName);
writeFileSync(mainPath, executable);
let outputs = 0;
let mainInputs = 0;
const script = lines.filter(line => !Object.hasOwn(requires, resource(line)?.group ?? '')).map(line => {
  if (line.startsWith('!define MAINBINARYSRCPATH "')) { mainInputs++; return `!define MAINBINARYSRCPATH "${mainPath}"`; }
  if (line === '!define OUTFILE "nsis-output.exe"') { outputs++; return `!define OUTFILE "${join(output, name)}"`; }
  return line;
}).join('\r\n');
if (outputs !== 1 || mainInputs !== 1 || !script.includes('!ifdef DA_COMPACT_UPDATE')) throw Error('Unexpected NSIS installer template');
const path = join(compiled, 'compact-installer.nsi');
writeFileSync(path, script);
execFileSync(join(process.env.LOCALAPPDATA, 'tauri/NSIS/makensis.exe'), ['/V2', '/DDA_COMPACT_UPDATE', path], { cwd: compiled, stdio: 'inherit' });
console.log(name);
