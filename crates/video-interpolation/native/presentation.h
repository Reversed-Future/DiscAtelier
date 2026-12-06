#pragma once
// The interactive chain runs for each render, after the static interpolator.
// Count a given timestamp once, including across pause redraws.
static volatile LONG presented=-1;
__declspec(dllexport) LONG atelier_rife_presented_v1(void) {
    return InterlockedCompareExchange(&presented,0,0);
}
static picture_t *observe_output(filter_t *filter,picture_t *pic) {
    int64_t *previous=(int64_t*)filter->p_sys;
    if(pic && pic->date!=*previous) {
        *previous=pic->date;
        InterlockedIncrement(&presented);
    }
    return pic;
}
static int open_output(vlc_object_t *obj) {
    filter_t *f=(filter_t*)obj;
    f->p_sys=calloc(1,sizeof(int64_t));
    if(!f->p_sys) return VLC_ENOMEM;
    InterlockedExchange(&presented,0);
    f->pf_video_filter=observe_output;
    return VLC_SUCCESS;
}
static void close_output(vlc_object_t *obj) {
    InterlockedExchange(&presented,-1);
    free(((filter_t*)obj)->p_sys);
}
