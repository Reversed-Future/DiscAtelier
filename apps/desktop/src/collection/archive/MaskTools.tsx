import { Icon } from '../../ui/Icon';
import type { Retouch } from './useRetouch';

const names={brush:'画笔',polygon:'多边形',ellipse:'椭圆'};
const actions={erase:'擦除内部',outside:'擦除外部',restore:'恢复内部'};
const tools=Object.keys(names) as (keyof typeof names)[];
const operations=Object.keys(actions) as (keyof typeof actions)[];

export function MaskTools({tools:t}:{tools:Retouch}) {
  function slider(name:string,value:number,set:(v:number)=>void,min:number,max:number,suffix:string){
    return <label>{name}<input aria-label={name} type="range" min={min} max={max} value={value}
      onChange={e=>set(Number(e.target.value))}/><span>{value}{suffix}</span></label>;
  }
  const ellipse=t.tool==='ellipse';
  return <div className="mask-tools">
    <div className="mask-kinds" role="group" aria-label="修整工具">
      <i aria-hidden="true" style={{transform:'translateX('+tools.indexOf(t.tool)*100+'%)'}}/>
      {tools.map(kind=><button type="button" key={kind} aria-pressed={kind===t.tool}
        disabled={t.pending && kind!==t.tool} onClick={()=>t.setTool(kind)}>{names[kind]}</button>)}
    </div>
    <div className="mask-options pane-stack persistent-pages">
      <div inert={ellipse}>
        <div className="segmented-pair">
          <button type="button" aria-pressed={!t.restore} onClick={()=>t.setRestore(false)}>擦除</button>
          <button type="button" aria-pressed={t.restore} onClick={()=>t.setRestore(true)}>恢复</button>
        </div>
        <div className="mask-path pane-stack persistent-pages">
          <div inert={t.polygon}>{slider('大小',t.size,t.setSize,2,200,'')}</div>
          <div inert={!t.polygon}>
            <button type="button" className="text-button" onClick={t.finish} disabled={t.vertices.length<3}>闭合选区</button>
            <button type="button" className="text-button" onClick={t.resetPath} disabled={!t.vertices.length}>取消选区</button>
          </div>
        </div>
      </div>
      <div inert={!ellipse} className="oval-actions">
        {operations.map(op=><button type="button" key={op} className="text-button" disabled={!t.oval}
          onClick={()=>t.applyOval(op)}>{actions[op]}</button>)}
        <button type="button" className="icon-button" aria-label="取消椭圆选区" title="取消选区 (Esc)"
          disabled={!t.oval} onClick={t.resetPath}><Icon name="close"/></button>
      </div>
    </div>
    {slider('不透明度',t.opacity,t.setOpacity,1,100,'%')}
    {slider('羽化',t.feather,t.setFeather,0,100,'%')}
    <div className="mask-history">
      <button type="button" aria-label="撤销" className="icon-button" title="撤销 (Ctrl+Z)" disabled={!t.canUndo} onClick={t.undo}><Icon name="lyricReset"/></button>
      <button type="button" aria-label="重做" className="icon-button" title="重做 (Ctrl+Y)" disabled={!t.canRedo} onClick={t.redo}><Icon name="lyricReset"/></button>
      <button type="button" className="text-button" disabled={!t.strokes.length || t.pending} onClick={()=>t.push(null)}>重置修整</button>
    </div>
  </div>;
}
