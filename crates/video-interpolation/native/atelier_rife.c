#define MODULE_STRING "atelier_rife"
#define __PLUGIN__ 1
#include <winsock2.h>
static inline int poll(struct pollfd *fds,unsigned n,int timeout) { return WSAPoll(fds,n,timeout); }
#include <windows.h>
#include <vlc_common.h>
#include <vlc_plugin.h>
#include <vlc_filter.h>
#include <vlc_picture.h>
#include <vlc_threads.h>
#include "worker_client.h"
#include "control.h"
#include "scene.h"
#include "budget.h"
#include "cadence.h"
#include "lookahead.h"
#include "preroll_cache.h"
#include "presentation.h"

struct filter_sys_t {
    Worker worker;
    wchar_t dir[MAX_PATH];
    bool attempted;
    Lookahead ahead;
    Preload cache;
    int depth, width, height, frame_size;
    LONG config;
    Budget budget;
    Scene scene;
    int64_t launched_at, first_ready;
    FILE *log;
};
static SRWLOCK session_lock=SRWLOCK_INIT;
static filter_sys_t *main_filter;

static void transfer(picture_t *pic, unsigned char *data, int depth, bool read) {
    for (int p=0;p<3;p++) {
        const int width=(pic->format.i_visible_width>>!!p)*(depth==10?2:1);
        unsigned char *line=pic->p[p].p_pixels;
        for (int j=0;j<(int)(pic->format.i_visible_height>>!!p);j++) {
            if (read) memcpy(data,line,width);
            else memcpy(line,data,width);
            line+=pic->p[p].i_pitch;
            data+=width;
        }
    }
}

static void reset_filter(filter_t *f) {
    filter_sys_t *s=f->p_sys;
    discard(&s->ahead);
    s->budget=(Budget){.height=s->budget.height,.factor=s->budget.factor};
    s->scene=(Scene){.automatic=ANIMATION};
    if(s->cache.checks) clear_preload(&s->cache);
    s->cache.offset=0;
}

static void flush(filter_t *f) {
    AcquireSRWLockExclusive(&session_lock);
    reset_filter(f);
    ReleaseSRWLockExclusive(&session_lock);
}

static picture_t *drain(filter_t *f,picture_t *in) {
    filter_sys_t *s=f->p_sys;
    s->scene=(Scene){.automatic=ANIMATION};
    return release_originals(&s->ahead,in);
}

static void complete(filter_sys_t *s,Pending *p,picture_t *next) {
    RifeSlot *job=p->job;
    picture_t *out=p->pic;
    const int factor=p->plan.count;
    const int64_t start=mdate(), interval=next->date-out->date;
    const int64_t wait=fixed_fps(p->factor)?__min(interval-6000,34000):(factor==4?32000:16000);
    const int64_t deadline=__min(p->plan.date[0]-6000,start+wait);
    while(job && load_state(&job->state)!=DONE && mdate()<deadline) Sleep(1);
    int64_t wake=mdate(), copy_start=monotonic_us();
    bool ready=job && load_state(&job->state)==DONE && job->sequence==p->sequence &&
        job->epoch==s->ahead.epoch && job->pts==out->date && job->next_pts==next->date;
    bool missed=(job && !ready) || p->decision==3;
    if(fixed_fps(p->factor))
        measure_headroom(&s->ahead,missed,ready,ready?job->total_ms+job->queue_ms:0.,interval);
    if(missed) InterlockedExchangeAdd(&late,factor-1);
    else if(p->decision) InterlockedIncrement(&protected_pairs);
    const bool hold=fixed_fps(p->factor) && (p->decision==1 || p->decision==2);
    const int64_t original=out->date;
    out->date=p->plan.date[0];
    int inserted=0;
    if(ready || hold || p->cached) {
        if(ready) InterlockedExchange(&last_us,(LONG)(1000*job->inference_ms/(factor-1)));
        picture_t *tail=out;
        for(int i=1;i<factor;i++) {
            picture_t *mid=hold?picture_Clone(out):picture_NewFromFormat(&out->format);
            if(!mid) {InterlockedExchangeAdd(&late,factor-i);break;}
            picture_CopyProperties(mid,out);
            mid->date=p->plan.date[i];
            mid->p_next=NULL;
            if(ready) transfer(mid,job->result[i-1],s->depth,false);
            if(p->cached) transfer(mid,p->cached+(i-1)*s->frame_size,s->depth,false);
            tail->p_next=mid;
            tail=mid;
            ++inserted;
            if(ready || p->cached) InterlockedIncrement(&generated);
        }
    }
    if(s->budget.height==p->height && s->budget.factor==p->factor)
        adjust(&s->budget,s->config,original,interval,missed,ready,ready?job->total_ms:0.);
    if(s->log) {
        int64_t end=mdate(), returned=monotonic_us()-copy_start;
        fprintf(s->log,"%lld,%lld,%d,%d,%d,%.3f,%.3f,%d,%d,%lld,%lld,%lld,%lld,%lld,%lld,%lld,%lld,%d,%d,%lld\n",
            (long long)original,(long long)(out->date-end),p->height,job!=NULL,
            (ready || p->cached) && inserted>0,ready?job->inference_ms:0.,ready?job->total_ms:0.,p->decision,factor,
            (long long)p->sequence,(long long)s->ahead.epoch,(long long)p->copy_us,
            (long long)(wake-start),(long long)returned,(long long)p->lead,
            (long long)(s->first_ready-s->launched_at),(long long)s->worker.launch_us,
            (ready || p->cached)?inserted:0,hold?inserted:0,(long long)out->date);
    }
    free(p->cached);
}

static void submit(filter_sys_t *s,Pending *p,picture_t *in) {
    Lookahead *a=&s->ahead;
    p->height=s->budget.height;
    p->factor=s->budget.factor;
    p->decision=protect(&s->scene,p->pic,in,s->depth,s->config);
    if(!p->decision && p->height==(s->config>>12))
        find_preloaded(&s->cache,p,in,s->depth,s->config);
    const int64_t offset=s->cache.offset;
    p->plan=cadence(p->factor,p->pic->date+offset,in->date+offset);
    for(int i=0;i<p->plan.count;i++) p->plan.date[i]-=offset;
    if(p->plan.count==1) return;
    p->lead=p->pic->date-mdate();
    if(p->decision || p->cached) return;
    RifeSlot *job=acquire_job(s->worker.queue,a);
    if(!job) {p->decision=3;return;}
    p->job=job;
    job->epoch=a->epoch;
    job->sequence=p->sequence=++a->serial;
    job->source_w=s->width; job->source_h=s->height;
    job->factor=p->plan.count; job->depth=s->depth; job->height=p->height;
    job->pts=p->pic->date; job->next_pts=in->date;
    job->shared_motion=fixed_fps(p->factor) && job->factor>2;
    for(int i=1;i<job->factor;i++)
        job->fraction[i-1]=fixed_fps(p->factor)
            ? (float)(p->plan.date[i]-job->pts)/(job->next_pts-job->pts)
            : (float)i/job->factor;
    job->reuse=a->last_height==job->height && a->last_pts==job->pts;
    a->last_height=job->height; a->last_pts=in->date;
    int64_t copy_start=monotonic_us();
    if(!job->reuse) transfer(p->pic,job->a,s->depth,true);
    transfer(in,job->b,s->depth,true);
    job->posted=monotonic_us();
    p->copy_us=job->posted-copy_start;
    InterlockedExchange(&job->state,QUEUED);
    SetEvent(s->worker.wake);
}

static void start_worker(filter_sys_t *s,LONG config) {
    s->attempted=true;
    wchar_t models[MAX_PATH];
    AcquireSRWLockShared(&model_lock);
    wcscpy(models,*model_root?model_root:s->dir);
    ReleaseSRWLockShared(&model_lock);
    s->launched_at=mdate();
    int warm=(s->log && getenv("DISCATELIER_RIFE_COLD"))?0:config>>12;
    if(!launch_worker(&s->worker,s->dir,models,warm,s->depth)) publish(UNAVAILABLE,0,0);
    else publish(WARMING,0,0);
}

#include "preroll_reader.h"

static picture_t *process_locked(filter_t *f,picture_t *in) {
    filter_sys_t *s=f->p_sys;
    Lookahead *a=&s->ahead;
    if(!in) return drain(f,NULL);
    LONG config=source_config(load_state(&settings),s->height);
    if(s->config!=config) {
        clear_preload(&s->cache);
        s->config=config;
        s->budget=(Budget){.height=config>>12,.factor=(config>>8)&7};
        if(a->count) return drain(f,in);
        reset_filter(f);
    }
    if(!(config&ENABLE)) {publish(OFF,0,0);return in;}
    if(!s->attempted) start_worker(s,config);
    if(launching(&s->worker,0)) {
        publish(mdate()-s->launched_at>15000000?UNAVAILABLE:WARMING,0,0);
        return in;
    }
    RifeQueue *q=s->worker.queue;
    if(!s->worker.process || load_state(&q->phase)==FAILED ||
       WaitForSingleObject(s->worker.process,0)!=WAIT_TIMEOUT) {
        publish(UNAVAILABLE,0,0);
        return drain(f,in);
    }
    if(load_state(&q->phase)==LOADING) {
        publish(mdate()-s->launched_at>15000000?UNAVAILABLE:WARMING,0,0);
        return in;
    }
    if(!s->first_ready) s->first_ready=mdate();
    picture_t *prev=a->count?a->frames[a->count-1].pic:NULL;
    int64_t gap=prev?in->date-prev->date:0;
    if(!in->b_progressive || in->b_force || (prev && (gap<32000 || gap>52000)) ||
       stalled(q) || !can_process(&s->budget,in->date)) {
        publish(BYPASS,0,0);
        return drain(f,in);
    }
    publish(ACTIVE,s->budget.height,s->budget.factor);
    picture_t *out=NULL, **tail=&out;
    while(release_due(a,mdate(),gap)) {
        *tail=a->frames[0].pic;
        complete(s,&a->frames[0],a->frames[1].pic);
        while(*tail) tail=&(*tail)->p_next;
        --a->count;
        memmove(a->frames,a->frames+1,a->count*sizeof(Pending));
        if(!s->budget.height) {
            *tail=drain(f,in);
            return out;
        }
    }
    if(a->count) submit(s,&a->frames[a->count-1],in);
    a->frames[a->count++]=(Pending){.pic=in};
    return out;
}

static picture_t *process(filter_t *f,picture_t *in) {
    AcquireSRWLockExclusive(&session_lock);
    picture_t *out=f->p_sys->cache.building?in:process_locked(f,in);
    ReleaseSRWLockExclusive(&session_lock);
    return out;
}

static void close_filter(vlc_object_t *obj) {
    filter_t *f=(filter_t*)obj;
    filter_sys_t *s=f->p_sys;
    if(!s) return;
    AcquireSRWLockExclusive(&session_lock);
    if(main_filter==s) main_filter=NULL;
    publish(OFF,0,0);
    reset_filter(f);
    clear_preload(&s->cache);
    ReleaseSRWLockExclusive(&session_lock);
    shutdown_worker(&s->worker);
    if(s->log) fclose(s->log);
    free(s);
}

static picture_t *passthrough(filter_t *f,picture_t *pic) {
    (void)f;
    return pic;
}

static int open_filter(vlc_object_t *obj) {
    filter_t *f=(filter_t*)obj;
    const video_format_t *v=&f->fmt_in.video;
    if((v->i_chroma!=VLC_CODEC_I420 && v->i_chroma!=VLC_CODEC_I420_10L) ||
       !supported_size(v->i_visible_width,v->i_visible_height) || v->i_x_offset || v->i_y_offset ||
       v->b_color_range_full || v->space==COLOR_SPACE_BT2020 || v->space==COLOR_SPACE_BT601 ||
       (v->i_frame_rate_base && (uint64_t)v->i_frame_rate>30ULL*v->i_frame_rate_base) ||
       v->transfer==TRANSFER_FUNC_SMPTE_ST2084 || v->transfer==TRANSFER_FUNC_HLG) {
        // Do not let VLC's chain module silently convert unsupported sources.
        publish(BYPASS,0,0);
        f->p_sys=NULL;
        f->pf_video_filter=passthrough;
        return VLC_SUCCESS;
    }
    wchar_t dir[MAX_PATH];
    DWORD n=GetModuleFileNameW(NULL,dir,MAX_PATH);
    if(!n || n>=MAX_PATH-32 || !wcsrchr(dir,L'\\')) return VLC_EGENERIC;
    *wcsrchr(dir,L'\\')=0;
    filter_sys_t *s=calloc(1,sizeof(*s));
    if(!s) return VLC_ENOMEM;
    f->p_sys=s;
    s->depth=v->i_chroma==VLC_CODEC_I420?8:10;
    s->width=v->i_visible_width; s->height=v->i_visible_height;
    s->frame_size=frame_bytes(s->width,s->height,s->depth);
    reset_metrics();
    wcscpy(s->dir,dir);
    if(getenv("DISCATELIER_RIFE_TRACE")) {
        wchar_t file[MAX_PATH];
        swprintf(file,MAX_PATH,L"%ls\\rife-%lu.csv",dir,GetCurrentProcessId());
        s->log=_wfopen(file,L"a");
    }
    s->ahead.limit=s->log && getenv("DISCATELIER_RIFE_SHORT")?2:3;
    LONG config=source_config(load_state(&settings),s->height);
    if((config&ENABLE) && !(s->log && getenv("DISCATELIER_RIFE_COLD"))) start_worker(s,config);
    f->pf_video_filter=process;
    f->pf_flush=flush;
    AcquireSRWLockExclusive(&session_lock);
    main_filter=s;
    ReleaseSRWLockExclusive(&session_lock);
    return VLC_SUCCESS;
}

// VLC 3.0.22 drains p_next only for its static chain. This shortcut is
// enabled only for a local movie in the isolated preview with software decode.
vlc_module_begin()
    set_description("DiscAtelier RIFE preview")
    set_capability("video filter",999)
    add_shortcut("amf_frc")
    set_callbacks(open_filter,close_filter)
    add_submodule()
    set_description("DiscAtelier silent preroll")
    set_capability("video filter",0)
    add_shortcut("atelier_preroll")
    set_callbacks(open_reader,close_reader)
    add_submodule()
    set_description("DiscAtelier video output meter")
    set_capability("video filter",0)
    add_shortcut("atelier_presented")
    set_callbacks(open_output,close_output)
vlc_module_end()
