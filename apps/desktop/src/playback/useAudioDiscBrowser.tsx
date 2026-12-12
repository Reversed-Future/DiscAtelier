import { useState } from 'react';
import '../ui/segmentedPair.css';
import type { CSSProperties } from 'react';
import { Select } from '../ui/Select';

export function useAudioDiscBrowser(edition: string | undefined, discs: string[], playing?: string) {
  const keys = [...new Set(discs)];
  const multiple = keys.filter(Boolean).length > 1;
  const [choice, setChoice] = useState<{ edition?: string; playing?: string; key: string }>();
  // Follow playback across discs, while allowing independent browsing within the current song.
  if (choice && (choice.edition !== edition || choice.playing !== playing)) setChoice(undefined);
  const selected = choice && choice.edition === edition && choice.playing === playing && keys.includes(choice.key)
    ? choice.key : playing ?? keys[0];
  const key = multiple ? selected : undefined;
  const options = keys.map(id => ({ id, label: id ? (/^[0-9]+$/.test(id) ? 'Disc ' + id : id) : '未分盘曲目' }));
  function select(key: string) { setChoice({ edition, playing, key }); }
  const compact = options.length <= 3 && options.every(option => option.label.length <= 8);
  const picker = multiple && (compact
    ? <div className="segmented-pair audio-disc-segments" role="group" aria-label="切换碟片"
        style={{ '--disc-count': options.length, '--disc-index': keys.indexOf(selected) } as CSSProperties}>
        {options.map((option, index) => <button type="button" key={option.id} style={{ gridArea: `1 / ${index + 1}` }}
          aria-pressed={option.id === selected} onClick={() => select(option.id)}>{option.label}</button>)}
      </div>
    : <Select label="切换碟片" value={selected} fitContent options={options} onChange={select}/>);
  return { key, picker, includes: (disc: string) => !multiple || disc === selected };
}
