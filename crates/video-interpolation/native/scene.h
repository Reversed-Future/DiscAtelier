#pragma once
// Sparse luma grid, measured on the decoded source before subtitle composition.
typedef struct { unsigned samples, repeats; int automatic; } Scene;
static int protect(Scene *scene, picture_t *a, picture_t *b,int depth,LONG config) {
    unsigned sum=0, count=0, changed=0, gain=0, loss=0;
    for(int y=4;y<(int)a->format.i_visible_height;y+=8) {
        const uint8_t *l=a->p[0].p_pixels+y*a->p[0].i_pitch;
        const uint8_t *r=b->p[0].p_pixels+y*b->p[0].i_pitch;
        for(int x=4;x<(int)a->format.i_visible_width;x+=8) {
            int d=depth==10?(((const uint16_t*)l)[x]-((const uint16_t*)r)[x])/4:l[x]-r[x];
            sum+=abs(d); count++;
            changed+=abs(d)>8;
            gain+=d>24; loss+=d< -24;
        }
    }
    unsigned mad=sum*100/count;
    // Hysteresis: reassess every five seconds at 24 fps.
    if(mad<45) scene->repeats++;
    if(++scene->samples==120) {
        if(scene->repeats>36) scene->automatic=ANIMATION;
        if(scene->repeats<12) scene->automatic=LIVE;
        scene->repeats=scene->samples=0;
    }
    int mode=(config>>6)&3;
    if(mode==AUTO) mode=scene->automatic;
    if((config&DUP) && mad<25) return 1;
    if(mode==ANIMATION && (config&HOLD) && (mad<45 || changed*1000<count)) return 1;
    if((config&CUT) && mad>=(mode==CONCERT?2500:mode==LIVE?4200:3600)) return 2;
    if(mode==CONCERT && (config&FLASH) &&
       (gain*4>count || loss*4>count || changed*100>count*80)) return 2;
    return 0;
}
