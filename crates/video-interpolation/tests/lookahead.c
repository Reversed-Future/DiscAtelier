#include <stdbool.h>
#include <assert.h>
#include "../native/slot.h"
#include "../native/control.h"
#include "../native/cadence.h"

typedef struct picture_t { struct picture_t *p_next; int released; } picture_t;
static void picture_Release(picture_t *p) { assert(!p->released); p->released++; }
#include "../native/lookahead.h"

int main(void) {
    RifeQueue *q=calloc(1,sizeof(*q));
    assert(q);
    Lookahead adaptive={.limit=3,.count=3};
    adaptive.frames[0]=(Pending){.factor=FIXED_60,.plan={.date={100000}},.job=q->jobs};
    q->jobs[0].state=RUNNING;
    assert(!release_due(&adaptive,10000,41708));
    assert(!release_due(&adaptive,55000,41708));
    q->jobs[0].state=DONE;
    assert(release_due(&adaptive,95000,41708));
    for(int n=0;n<48;n++) measure_headroom(&adaptive,false,true,20.,41708);
    assert(release_due(&adaptive,10000,41708));
    measure_headroom(&adaptive,true,false,0.,41708);
    assert(!release_due(&adaptive,10000,41708));
    adaptive.count=4;
    assert(release_due(&adaptive,10000,41708));
    adaptive.count=2;
    adaptive.frames[0].factor=2;
    assert(!release_due(&adaptive,55000,41708));
    picture_t pics[4]={0};
    Lookahead a={.limit=3,.count=3};
    for(int i=0;i<3;i++) a.frames[i].pic=pics+i;
    q->jobs[0].state=DONE; q->jobs[1].state=IDLE; q->jobs[2].state=IDLE;
    a.frames[0].job=q->jobs;
    assert(acquire_job(q,&a)==q->jobs+1);
    q->jobs[1].state=RUNNING;
    assert(acquire_job(q,&a)==q->jobs+2);
    q->jobs[2].state=RUNNING;
    q->jobs[1].posted=monotonic_us()-300000;
    assert(stalled(q));
    assert(!acquire_job(q,&a));
    a.last_height=900;
    assert(release_originals(&a,pics+3)==pics);
    assert(a.count==0 && a.last_height==0 && a.epoch==1);
    for(int i=0;i<3;i++) assert(pics[i].p_next==pics+i+1 && !pics[i].released);
    assert(acquire_job(q,&a)==q->jobs);
    q->jobs[0].state=QUEUED;
    assert(!acquire_job(q,&a));
    a.count=3;
    discard(&a);
    assert(a.epoch==2 && a.count==0);
    for(int i=0;i<3;i++) assert(pics[i].released==1);
    free(q);
    return 0;
}
