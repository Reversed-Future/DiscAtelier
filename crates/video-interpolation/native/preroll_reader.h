#pragma once
// The playback worker pauses the original player before opening a second,
// silent VLC video output. Only that reader calls the functions below.
typedef struct { picture_t *last; int depth; } Reader;

// 1 begin, 2 poll, 3 commit, 0 cancel, 4 diagnostic hit count.
// Poll returns -1 on failure, 0 while warming, 1 when decoding may start,
// 2 once the target span has been covered.
__declspec(dllexport) int atelier_rife_preroll_v1(int command) {
    int status=-1;
    AcquireSRWLockExclusive(&session_lock);
    filter_sys_t *s=main_filter;
    if(!s) goto done;
    Preload *cache=&s->cache;
    LONG config=source_config(load_state(&settings),s->height);
    if(command==4) {status=cache->hits;goto done;}
    if(command==0 || command==3) {
        if(!command || cache->config!=config) clear_preload(cache);
        cache->building=false;
        discard(&s->ahead);
        s->scene=(Scene){.automatic=ANIMATION};
        status=(int)(cache->duration/1000);
        goto done;
    }
    if(command==1) {
        clear_preload(cache);
        if(!(config&ENABLE) || !fixed_fps((config>>8)&7)) goto done;
        discard(&s->ahead);
        s->config=config;
        s->budget=(Budget){.height=config>>12,.factor=(config>>8)&7};
        s->scene=(Scene){.automatic=ANIMATION};
        cache->config=config;
        cache->building=true;
        if(!s->attempted) start_worker(s,config);
        publish(WARMING,0,0);
    }
    if(!cache->building || config!=cache->config) goto done;
    if(launching(&s->worker,0)) {status=0;goto done;}
    if(!s->worker.process || WaitForSingleObject(s->worker.process,0)!=WAIT_TIMEOUT) goto done;
    int phase=load_state(&s->worker.queue->phase);
    if(phase==FAILED) goto done;
    if(phase==LOADING) {status=0;goto done;}
    status=preload_full(cache->duration,cache->count,cache->bytes,s->frame_size)?2:1;
done:
    ReleaseSRWLockExclusive(&session_lock);
    return status;
}

static void collect_pair(filter_sys_t *s,picture_t *left,picture_t *right) {
    Preload *cache=&s->cache;
    int64_t gap=right->date-left->date;
    if(gap<32000 || gap>52000 || preload_full(cache->duration,cache->count,cache->bytes,s->frame_size)) return;
    Pending p={.pic=left};
    submit(s,&p,right);
    if(p.job) {
        int64_t deadline=monotonic_us()+240000;
        while(load_state(&p.job->state)!=DONE && monotonic_us()<deadline) Sleep(1);
        if(load_state(&p.job->state)!=DONE) return;
        int size=(p.plan.count-1)*s->frame_size;
        unsigned char *pixels=malloc(size);
        if(!pixels) return;
        for(int i=0;i<p.plan.count-1;i++) memcpy(pixels+i*s->frame_size,p.job->result[i],s->frame_size);
        cache->entries[cache->count++]=(SavedPair){
            .left=fingerprint(left,s->depth),.right=fingerprint(right,s->depth),
            .pts=left->date,.span=gap,.pixels=pixels,.outputs=p.plan.count
        };
        cache->bytes+=size;
    } else if(p.decision==3) return;
    cache->duration+=gap;
}

static picture_t *read_ahead(filter_t *f,picture_t *pic) {
    if(!pic) return NULL;
    Reader *reader=(Reader*)f->p_sys;
    if(reader->last && reader->last->date==pic->date) return pic;
    AcquireSRWLockExclusive(&session_lock);
    filter_sys_t *s=main_filter;
    if(s && s->cache.building && s->depth==reader->depth &&
       s->width==(int)pic->format.i_visible_width && s->height==(int)pic->format.i_visible_height && s->config==source_config(load_state(&settings),s->height)
       && reader->last && pic->b_progressive && reader->last->b_progressive)
        collect_pair(s,reader->last,pic);
    ReleaseSRWLockExclusive(&session_lock);
    if(reader->last) picture_Release(reader->last);
    reader->last=picture_Hold(pic);
    return pic;
}

static int open_reader(vlc_object_t *obj) {
    filter_t *f=(filter_t*)obj;
    const video_format_t *v=&f->fmt_in.video;
    if((v->i_chroma!=VLC_CODEC_I420 && v->i_chroma!=VLC_CODEC_I420_10L)
       || !supported_size(v->i_visible_width,v->i_visible_height) || v->i_x_offset || v->i_y_offset)
        return VLC_EGENERIC;
    Reader *reader=calloc(1,sizeof(*reader));
    if(!reader) return VLC_ENOMEM;
    reader->depth=v->i_chroma==VLC_CODEC_I420?8:10;
    f->p_sys=(filter_sys_t*)reader;
    f->pf_video_filter=read_ahead;
    return VLC_SUCCESS;
}
static void close_reader(vlc_object_t *obj) {
    Reader *reader=(Reader*)((filter_t*)obj)->p_sys;
    if(reader->last) picture_Release(reader->last);
    free(reader);
}
