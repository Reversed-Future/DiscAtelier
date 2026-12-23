import { useState } from 'react';
import { saveShowRatedImages, useShowRatedImages } from '../game/imagePreference';
import SquishSwitch from '../ui/SquishSwitch';

export function GameSettings() {
  const show = useShowRatedImages();
  const [failed,setFailed] = useState(false);
  return <section>
    <div className="setting-row">
      <label htmlFor="game-show-rated">默认显示分级图片</label>
      <SquishSwitch id="game-show-rated" checked={show} onChange={next=>{
        try { saveShowRatedImages(next); setFailed(false); }
        catch { setFailed(true); }
      }} width={36} height={20} radius={0} colorDuration={220}/>
    </div>
    <p className="setting-hint">仅限年满 18 岁的用户开启。开启后，游戏图库和封面选择器会直接显示分级及未评级图片。关闭时默认模糊显示，点击可单独查看。</p>
    {failed && <p role="alert" className="form-error">无法保存图片显示设置，请重试。</p>}
  </section>;
}
