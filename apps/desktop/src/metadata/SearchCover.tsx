import { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import { musicbrainz } from './musicbrainz';

function discogsUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.hostname === 'i.discogs.com' && !url.port && !url.username && !url.password) return url.href;
  } catch { /* Empty or invalid image URL. */ }
}

// The release search API omits artwork availability. Only a confirmed absence
// (including an Archive 404) may show the empty state. Transport errors stay distinct.
const thumbnails = new Map<string, Promise<string | null>>();
function thumbnail(id: string) {
  const saved = thumbnails.get(id);
  if (saved) return saved;
  const request = musicbrainz.artwork(id, 250);
  if (thumbnails.size >= 32) thumbnails.delete(thumbnails.keys().next().value!);
  thumbnails.set(id, request);
  void request.catch(() => { if (thumbnails.get(id) === request) thumbnails.delete(id); });
  return request;
}

export function SearchCover({ id, thumb, cover, large = false }: { id: string | number; thumb: string; cover: string; large?: boolean }) {
  const host = useRef<HTMLSpanElement>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [art, setArt] = useState<string | null>();
  const [error, setError] = useState(false);
  const archive = typeof id === 'string';
  useEffect(() => {
    if (!archive || !thumb || !host.current) return;
    let live = true;
    const observer = new IntersectionObserver(entries => {
      if (!live || !entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      const read = large ? musicbrainz.artwork(id, 500) : thumbnail(id);
      void read.then(value => { if (live) setArt(value); }, () => { if (live) setError(true); });
    });
    observer.observe(host.current);
    return () => { live = false; observer.disconnect(); };
  }, [archive, id, thumb, large]);

  const src = archive ? (error ? null : art) : [discogsUrl(thumb), discogsUrl(cover)].find(url => url && !failed.includes(url));
  const waiting = archive && !!thumb && art === undefined && !error;
  const empty = !waiting && !src;
  const loaded = !!src && loadedSrc === src;
  return <span ref={host} className="search-cover" data-empty={empty} data-loading={!empty && !loaded} data-loaded={loaded}>
    {src && <img key={src} src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
      onLoad={() => setLoadedSrc(src)} onError={() => archive ? setError(true) : setFailed(values => [...values, src])}/>}
    {empty && <span className="search-cover-empty"><Icon name="disc"/>{error || failed.length ? '加载失败' : '暂无封面'}</span>}
  </span>;
}
