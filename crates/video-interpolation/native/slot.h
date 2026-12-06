#pragma once
#include <windows.h>
#include <stdint.h>

// Private ABI between the isolated VLC plugin and its single-session worker.
// Each plane is tightly packed, Y followed by U then V. No native pointers.
enum { WIDTH = 1920, HEIGHT = 1080, PIXELS = WIDTH * HEIGHT, CAPACITY = 2560 * 1440 * 3, JOBS = 3, MAX_OUTPUTS = 7 };
static inline int supported_size(int w,int h) {
    return (w==1920 && h==1080) || (w==2048 && h==1080) || (w==2560 && h==1440);
}
static inline int frame_bytes(int w,int h,int depth) {
    return w*h*3/2*(depth==10?2:1);
}
enum { LOADING, IDLE, QUEUED, RUNNING, DONE, FAILED };
typedef struct {
    volatile LONG state;
    int64_t sequence, epoch, posted;
    int depth, height, reuse, factor, source_w, source_h;
    int64_t pts, next_pts;
    float fraction[MAX_OUTPUTS-1];
    int shared_motion;
    double inference_ms, total_ms, input_ms, output_ms, queue_ms;
    unsigned char a[CAPACITY], b[CAPACITY], result[MAX_OUTPUTS-1][CAPACITY];
} RifeSlot;

static inline int inference_width(const RifeSlot *job) {
    return job->height==job->source_h ? job->source_w : job->height*16/9;
}

// v5: each job carries the interpolation positions for its own source interval.
// A completed buffer remains leased until the corresponding picture is retired.
typedef struct {
    volatile LONG phase, stop;
    int warm_height, warm_depth;
    RifeSlot jobs[JOBS];
} RifeQueue;

static inline int64_t monotonic_us(void) {
    LARGE_INTEGER ticks, freq;
    QueryPerformanceCounter(&ticks);
    QueryPerformanceFrequency(&freq);
    return (ticks.QuadPart/freq.QuadPart)*1000000 +
        (ticks.QuadPart%freq.QuadPart)*1000000/freq.QuadPart;
}
