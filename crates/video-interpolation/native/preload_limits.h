#pragma once
enum { PRELOAD_PAIRS=48, PRELOAD_BYTES=320*1024*1024, PRELOAD_US=1350000 };
static int preload_full(int64_t duration,int pairs,int bytes,int frame_size) {
    return duration>=PRELOAD_US || pairs>=PRELOAD_PAIRS || bytes+(MAX_OUTPUTS-1)*frame_size>PRELOAD_BYTES;
}
