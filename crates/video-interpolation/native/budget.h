#pragma once
typedef struct {
    int height, factor;
    unsigned misses, fast;
    int64_t window_start, recovery, retry_at;
} Budget;
// No inference samples arrive during passthrough. Retry the lowest tier
// after a cooldown instead of remaining disabled for the entire session.
static bool can_process(Budget *b, int64_t now) {
    if(b->height) return true;
    if(!b->retry_at) b->retry_at=now+15000000;
    if(now<b->retry_at) return false;
    *b=(Budget){.height=720,.factor=fixed_fps(b->factor)?b->factor:2};
    return true;
}
static void adjust(Budget *b, LONG config, int64_t now, int64_t interval,
                   bool missed, bool ready, double duration) {
    if(!(config&ADAPT)) return;
    // Worker duration is in milliseconds, VLC timestamps in microseconds.
    if(missed || (ready && duration*1000.>=0.62*interval)) {
        b->misses+=missed;
        b->recovery=0;
        b->fast=0;
    } else if(ready) {
        if(!b->recovery) b->recovery=now;
        ++b->fast;
    }
    if(!b->window_start) b->window_start=now;
    if(now-b->window_start<3000000) return;
    if(b->misses>=5) {
        if(b->height>720) b->height=b->height==1440?1080:b->height==1080?900:720;
        else if(!fixed_fps(b->factor) && b->factor>2) --b->factor;
        else b->height=0;
        b->fast=0; b->recovery=0;
    } else if(b->fast>=90 && b->recovery && now-b->recovery>=15000000) {
        if(b->factor<((config>>8)&7)) ++b->factor;
        else if(b->height<(config>>12)) b->height=b->height==720?900:b->height==900?1080:1440;
        b->fast=0; b->recovery=0;
    }
    b->misses=0;
    b->window_start=now;
}
