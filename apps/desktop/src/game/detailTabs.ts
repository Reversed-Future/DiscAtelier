import type { GameMetadata } from './catalog';
import { staffGroups, webLink, type GameDetails } from './supplement.ts';

export function galleryGroups(game: GameMetadata) {
  return [{name:'截图', urls:game.screenshots}, {name:'封面', urls:game.details?.covers ?? []}]
    .map(group => ({...group, urls:group.urls.filter(url => url.trim())}))
    .filter(group => group.urls.length);
}

export function hasReferences(details?: GameDetails) {
  return !!details && (details.ratings.length > 0 || details.links.some(link => webLink(link.url)));
}

export function hasSites(details?: GameDetails) {
  return hasReferences(details) || !!details?.kunId.trim();
}

export function gameDetailTabs(game: GameMetadata | undefined, archive: boolean) {
  const tabs = [{id:'metadata', label:'资料'}];
  if (game?.characters.trim()) tabs.push({id:'characters', label:'角色'});
  if (game && staffGroups(game.staff).some(row => row.names.some(name => name.trim())))
    tabs.push({id:'staff', label:'制作人员'});
  if (game && galleryGroups(game).length) tabs.push({id:'gallery', label:'图库'});
  if (hasSites(game?.details)) tabs.push({id:'sites', label:'站点与资源'});
  // These are also entry points for adding accessories and editing the purchase.
  if (archive) tabs.push({id:'archive', label:'实体'});
  tabs.push({id:'purchase', label:'购入'});
  return tabs;
}
