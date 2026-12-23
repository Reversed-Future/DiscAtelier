import type { Work } from './catalog';

// External NextMoe fields. The forum work ID belongs to the claim, not the catalog.
interface Artwork { url: string; sexual: string | null }
export interface WorkDetails {
  olang?: string | null;
  claim?: { site: string; site_work_id: string; state: string } | null;
  covers?: Artwork[];
  characters?: { display_name: string; spoiler: string; roster_role: string;
    localized?: Record<string,{value:string}>; voices?: {display_name:string}[];
    image?: Artwork | null; figure?: Artwork | null }[];
  ratings?: {source:string; score:number | null; vote_count:number | null}[];
  links?: {source:string; url:string}[];
}

// Edition snapshot. The user-editable text remains authoritative.
export interface GameDetails {
  originalLanguage?: string;
  cast: {name:string; translated:string; role:string; voices:string[]; portrait:string; figure:string}[];
  intros: {lang:string; text:string}[];
  covers:string[];
  restricted:string[];
  ratings:{site:string; score:number; votes:number | null}[];
  links:{site:string; url:string}[];
  kunId:string;
}
const unique = (values:string[]) => [...new Set(values.filter(Boolean))];
export function introductionPages(details:GameDetails | undefined, notes:string) {
  const intros = details?.intros ?? [];
  const original = intros.find(i => i.lang === details?.originalLanguage);
  const saved = intros.find(i => i.text === notes);
  return [
    ...(original ? [original] : []),
    ...(notes && (!saved || saved !== original) ? [saved ?? {lang:'自定义',text:notes}] : []),
    ...intros.filter(i => i !== original && i !== saved),
  ];
}
export function staffText(work:Work) {
  return (work.credits ?? []).map(g => g.role_name + ' · ' + unique(g.credits.map(c => c.display_name)).join('、')).join('\n');
}
export function staffGroups(text:string) {
  const groups = new Map<string,Set<string>>();
  for (const line of text.split('\n').filter(Boolean)) {
    const split = line.indexOf(' · ');
    const role = split < 0 ? '' : line.slice(0,split);
    const names = groups.get(role) ?? new Set<string>();
    for (const name of split < 0 ? [line] : line.slice(split+3).split('、')) if (name) names.add(name);
    groups.set(role,names);
  }
  return [...groups].map(([role,names]) => ({role,names:[...names]}));
}
export function webLink(value:string) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.port ? url : null;
  } catch { return null; }
}
export function supplement(work:Work) {
  const restricted = new Set<string>();
  function artwork(image?:Artwork | null, allowRestricted = false) {
    if (!image?.url.startsWith('https://image.kungal.iloveren.link/')) return '';
    if (image.sexual !== 'safe') {
      if (!allowRestricted) return '';
      restricted.add(image.url);
    }
    return image.url;
  }
  const screenshots = unique((work.screenshots ?? []).map(i => artwork(i,true)));
  const claim = work.claim;
  const details:GameDetails = {
    originalLanguage:work.olang ?? '',
    kunId: claim?.site === 'kungal' && claim.state === 'live' && /^[1-9]\d*$/.test(claim.site_work_id) ? claim.site_work_id : '',
    cast:(work.characters ?? []).filter(c => c.spoiler === 'none').map(c => ({
      name:c.display_name, translated:c.localized?.['zh-Hans']?.value || '', role:c.roster_role,
      voices:unique((c.voices ?? []).map(v => v.display_name)), portrait:artwork(c.image), figure:artwork(c.figure),
    })),
    intros:(work.intros ?? []).filter(i=>i.value).map(i=>({lang:i.lang,text:i.value})),
    covers:unique((work.covers ?? []).map(i=>artwork(i,true))),
    restricted:[...restricted],
    ratings:(work.ratings ?? []).flatMap(r => r.score == null ? [] : [{site:r.source,score:r.score,votes:r.vote_count ?? null}]),
    links:(work.links ?? []).flatMap(l => webLink(l.url) ? [{site:l.source,url:l.url}] : []),
  };
  return {details,screenshots};
}
