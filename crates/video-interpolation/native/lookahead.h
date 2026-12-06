#pragma once
// Each entry owns its original VLC picture and, except for the newest,
// optionally holds a lease on a shared slot until presentation or flush.
typedef struct {
    picture_t *pic;
    RifeSlot *job;
    unsigned char *cached;
    Cadence plan;
    int decision, height, factor;
    int64_t sequence, copy_us, lead;
} Pending;
typedef struct {
    Pending frames[JOBS+1];
    unsigned count, limit, headroom;
    int64_t epoch, serial, last_pts;
    int last_height;
} Lookahead;

static int load_state(volatile LONG *state) {
    return InterlockedCompareExchange(state,0,0);
}

// VLC requests another decoded picture immediately on an empty return.
// Keep a third job in flight when recent processing approaches a full
// source interval. Shorten only after sustained headroom, never on one cut.
static void measure_headroom(Lookahead *a,bool missed,bool ready,double duration,int64_t gap) {
    if(missed || (ready && duration*1000.>=gap*0.86)) a->headroom=0;
    else if(ready && duration*1000.<gap*0.72 && a->headroom<48) ++a->headroom;
}

static bool release_due(Lookahead *a,int64_t now,int64_t gap) {
    if(a->count<2) return false;
    Pending *p=&a->frames[0];
    if(a->limit==2 || !fixed_fps(p->factor)) return a->count>=a->limit;
    if(a->count>=JOBS+1) return true;
    if(a->count<3) return false;
    if(a->headroom>=48 && (!p->job || load_state(&p->job->state)==DONE)) return true;
    return p->plan.date[0]-now<gap/4 && (!p->job || load_state(&p->job->state)==DONE);
}

static RifeSlot *acquire_job(RifeQueue *queue,Lookahead *ahead) {
    for(int i=0;i<JOBS;i++) {
        RifeSlot *slot=&queue->jobs[i];
        int status=load_state(&slot->state);
        if(status!=IDLE && status!=DONE) continue;
        bool leased=false;
        for(unsigned k=0;k<ahead->count;k++) leased|=ahead->frames[k].job==slot;
        if(!leased) return slot;
    }
    return NULL;
}

static bool stalled(RifeQueue *queue) {
    int64_t now=monotonic_us();
    for(int i=0;i<JOBS;i++) {
        RifeSlot *job=&queue->jobs[i];
        int state=load_state(&job->state);
        if((state==RUNNING || state==QUEUED) && now-job->posted>250000) return true;
    }
    return false;
}

static void discard(Lookahead *ahead) {
    for(unsigned i=0;i<ahead->count;i++) {
        free(ahead->frames[i].cached);
        picture_Release(ahead->frames[i].pic);
    }
    ahead->count=0;
    ahead->last_height=0;
    ahead->headroom=0;
    ++ahead->epoch;
}

static picture_t *release_originals(Lookahead *ahead,picture_t *in) {
    while(ahead->count) {
        picture_t *pic=ahead->frames[--ahead->count].pic;
        free(ahead->frames[ahead->count].cached);
        pic->p_next=in;
        in=pic;
    }
    discard(ahead);
    return in;
}
