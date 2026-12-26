import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { checkRelease } from './channels.mjs';

// Inputs are an exact GitHub Release response and the installer just built.
const [responsePath, installerPath] = process.argv.slice(2);
if (!responsePath || !installerPath) throw new Error('Usage: prepare-update.mjs <release-response.json> <installer.exe>');
const release = JSON.parse(readFileSync(responsePath, 'utf8').replace(/^\uFEFF/, ''));
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
checkRelease(release, version);
if (!release.draft) throw new Error('Expected matching draft release');
// The first release after a tagged baseline must credit contributions in its public body.
const previous = execFileSync('git', ['describe', '--tags', '--first-parent', '--abbrev=0', '--match', 'v[0-9]*', `v${version}^`], { encoding: 'utf8' }).trim();
const notesPath = join('.github', 'release-notes', `after-${previous}.md`);
if (existsSync(notesPath)) {
  const credits = readFileSync(notesPath, 'utf8').split('### 社区贡献')[1]?.trim();
  if (!credits || !release.body?.includes(credits)) throw new Error(`请在 GitHub Release 正文中保留 ${notesPath} 的社区贡献署名及 PR 链接。`);
}
const installerName = `DiscAtelier_${version}_x64-setup.exe`;
if (basename(installerPath) !== installerName) throw new Error('Unexpected installer filename');
const matches = release.assets.filter(asset => asset.name === installerName);
if (matches.length !== 1) throw new Error('Upload exactly one installer first');
const remote = matches[0];
if (!/^https:\/\/api\.github\.com\/repos\/Reversed-Future\/DiscAtelier\/releases\/assets\/[0-9]+$/.test(remote.url)
    || remote.state !== 'uploaded') throw new Error('Unexpected asset endpoint or state');
const installer = readFileSync(installerPath);
const sha256 = createHash('sha256').update(installer).digest('hex');
if (remote.digest !== `sha256:${sha256}` || remote.size !== installer.length) throw new Error('Uploaded installer differs');
const signaturePath = `${installerPath}.sig`;
const signature = readFileSync(signaturePath, 'utf8').trim();
if (!signature) throw new Error('Missing signature');
const directory = resolve('artifacts/release', version);
mkdirSync(directory, { recursive: true });
const latest = {
  version,
  notes: release.body || '',
  platforms: { 'windows-x86_64': { url: remote.url, signature } },
};
const bundle = dirname(installerPath);
const { components, requires } = JSON.parse(readFileSync(join(bundle, 'components.json')));
const compactFiles = [];
if (Object.keys(requires).length) {
  const name = `DiscAtelier_${version}_x64-update.exe`;
  const path = join(bundle, name);
  const bytes = readFileSync(path);
  const assets = release.assets.filter(asset => asset.name === name);
  const asset = assets[0];
  if (assets.length !== 1 || asset.state !== 'uploaded' || asset.size !== bytes.length ||
      asset.digest !== 'sha256:' + createHash('sha256').update(bytes).digest('hex') ||
      !/^https:\/\/api\.github\.com\/repos\/Reversed-Future\/DiscAtelier\/releases\/assets\/[0-9]+$/.test(asset.url)) throw Error('Upload the matching compact installer first');
  const signature = readFileSync(path + '.sig', 'utf8').trim();
  if (!signature) throw Error('Compact installer signature missing');
  latest.compact = { url: asset.url, signature, requires };
  compactFiles.push(path, path + '.sig');
}
writeFileSync(`${directory}/latest.json`, JSON.stringify(latest, null, 2) + '\n');
const receipt = {
  version, platform: 'windows-x86_64',
  sourceCommit: execFileSync('git', ['rev-parse', `v${version}^{commit}`], { encoding: 'utf8' }).trim(),
  installer: { name: installerName, size: installer.length, sha256 },
  components,
  updater: { enabled: true, requireSignedVersion: true },
};
writeFileSync(`${directory}/release-manifest.json`, JSON.stringify(receipt, null, 2) + '\n');
const files = [installerPath, signaturePath, ...compactFiles, `${directory}/latest.json`, `${directory}/release-manifest.json`];
writeFileSync(`${directory}/SHA256SUMS.txt`, files.map(file =>
  `${createHash('sha256').update(readFileSync(file)).digest('hex')}  ${basename(file)}`
).join('\n') + '\n');
console.log(JSON.stringify({ directory, version, installerName, size: installer.length, sha256 }));
