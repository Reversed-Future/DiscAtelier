// The two formats accepted by the desktop updater. Stable follows all betas of the same version.
export function releaseVersion(version) {
  const match = typeof version === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.([1-9]\d*))?$/.exec(version);
  if (!match) throw Error('Expected X.Y.Z or X.Y.Z-beta.N');
  return { core: match.slice(1, 4).map(BigInt), beta: match[4] ? BigInt(match[4]) : null };
}

export function checkRelease(release, version) {
  const prerelease = releaseVersion(version).beta !== null;
  if (release.tag_name !== 'v' + version || release.prerelease !== prerelease)
    throw Error('Release tag or pre-release flag does not match the build');
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i] ? 1 : -1;
  }
  if (a.beta === b.beta) return 0;
  if (a.beta === null) return 1;
  return b.beta === null || a.beta < b.beta ? -1 : 1;
}

export function previousVersion(version, tags) {
  const target = releaseVersion(version);
  let best;
  for (const tag of tags) {
    if (!tag.startsWith('v')) continue;
    const name = tag.slice(1);
    let parsed;
    try { parsed = releaseVersion(name); } catch { continue; }
    if (target.beta === null && parsed.beta !== null) continue;
    if (compare(parsed, target) < 0 && (!best || compare(parsed, best.parsed) > 0)) best = { parsed, name };
  }
  return best?.name;
}
