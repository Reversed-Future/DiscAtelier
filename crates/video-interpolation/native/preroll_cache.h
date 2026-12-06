#pragma once
// A paused main decoder and a video-only reader have different clocks. Match
// both decoded pictures, then translate the grid into the main clock domain.
#include "preload_limits.h"
typedef struct {
    uint64_t left,right;
    int64_t pts,span;
    unsigned char *pixels;
    int outputs;
} SavedPair;
typedef struct {
    SavedPair entries[PRELOAD_PAIRS];
    int count, bytes, checks, hits;
    int64_t duration, offset;
    bool building, aligned;
    LONG config;
} Preload;

static void clear_preload(Preload *cache) {
    for(int i=0;i<cache->count;i++) free(cache->entries[i].pixels);
    *cache=(Preload){0};
}

static uint64_t fingerprint(picture_t *pic,int depth) {
    uint64_t h=14695981039346656037ULL;
    for(int p=0;p<3;p++) {
        const int width=(pic->format.i_visible_width>>!!p)*(depth==10?2:1);
        const unsigned char *row=pic->p[p].p_pixels;
        for(int y=0;y<(int)(pic->format.i_visible_height>>!!p);y++,row+=pic->p[p].i_pitch)
            for(int x=0;x<width;x+=8) {
                uint64_t word;
                memcpy(&word,row+x,8);
                h=(h^word)*1099511628211ULL;
            }
    }
    return h;
}

static void find_preloaded(Preload *cache,Pending *p,picture_t *next,int depth,LONG config) {
    if(cache->building || !cache->count) return;
    if(cache->config!=config || ++cache->checks>cache->count+6) {
        int64_t offset=cache->offset;
        clear_preload(cache);
        cache->offset=offset;
        return;
    }
    uint64_t left=fingerprint(p->pic,depth),right=fingerprint(next,depth);
    int64_t span=next->date-p->pic->date;
    for(int i=0;i<cache->count;i++) {
        SavedPair *e=&cache->entries[i];
        if(!e->pixels || e->left!=left || e->right!=right || llabs(span-e->span)>2000) continue;
        int64_t offset=cache->aligned?cache->offset:e->pts-p->pic->date;
        if(llabs(p->pic->date+offset-e->pts)>2000) continue;
        Cadence plan=cadence(p->factor,p->pic->date+offset,next->date+offset);
        if(plan.count!=e->outputs) continue;
        cache->aligned=true;
        cache->offset=offset;
        p->cached=e->pixels;
        e->pixels=NULL;
        ++cache->hits;
        return;
    }
}
