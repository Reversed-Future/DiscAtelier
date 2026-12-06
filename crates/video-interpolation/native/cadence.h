#pragma once
#include <stdint.h>
#include "rates.h"

// Absolute microsecond clock. Rounding each tick independently keeps 23.976
// sources in phase through timestamp jitter, skipped pairs and seeks.
typedef struct {
    int count;
    int64_t date[MAX_OUTPUTS];
} Cadence;

static int64_t nearest_tick(int64_t pts,int fps) {
    return pts/1000000*fps + ((pts%1000000)*fps+500000)/1000000;
}

static int64_t tick_date(int64_t tick,int fps) {
    return tick/fps*1000000 + ((tick%fps)*1000000+fps/2)/fps;
}

static Cadence cadence(int rate,int64_t left,int64_t right) {
    Cadence plan={0};
    int fps=fixed_fps(rate);
    if(fps) {
        int64_t first=nearest_tick(left,fps);
        plan.count=(int)(nearest_tick(right,fps)-first);
        // At 120 Hz a 52 ms interval may cover seven presentation ticks.
        if(plan.count<1 || plan.count>MAX_OUTPUTS) {
            plan.count=1;
            plan.date[0]=left;
            return plan;
        }
        for(int i=0;i<plan.count;i++) plan.date[i]=tick_date(first+i,fps);
    } else if(rate>=2 && rate<=4) {
        plan.count=rate;
        for(int i=0;i<rate;i++) plan.date[i]=left+(right-left)*i/rate;
    }
    return plan;
}
