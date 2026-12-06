#pragma once
// v1 preview control word. The Rust adapter constructs this value atomically.
// No file paths, frame buffers, or application handles cross the control ABI.
enum { ENABLE=1, ADAPT=2, CUT=4, DUP=8, FLASH=16, HOLD=32 };
enum { AUTO, ANIMATION, LIVE, CONCERT };
#include "rates.h"
enum { OFF, WARMING, ACTIVE, BYPASS, UNAVAILABLE };
static volatile LONG settings=0;
static wchar_t model_root[MAX_PATH];
static SRWLOCK model_lock=SRWLOCK_INIT;
__declspec(dllexport) int atelier_rife_root_v1(const wchar_t *dir) {
    if(!dir || wcslen(dir)>=MAX_PATH) return 0;
    AcquireSRWLockExclusive(&model_lock);
    wcscpy(model_root,dir);
    ReleaseSRWLockExclusive(&model_lock);
    return 1;
}
// A quality preference is an upper bound. Never enlarge a smaller input.
static LONG source_config(LONG word,int source_height) {
    return (word>>12)>source_height ? (word&0xfff)|(source_height<<12) : word;
}
static volatile LONG report;
static volatile LONG generated, late, protected_pairs, last_us;

__declspec(dllexport) void atelier_rife_configure_v1(LONG next) {
    int height=next>>12, factor=(next>>8)&7;
    if((height!=1440 && height!=720 && height!=900 && height!=1080) ||
       ((factor<2 || factor>4) && !fixed_fps(factor))) next=0;
    InterlockedExchange(&settings,next);
}
__declspec(dllexport) void atelier_rife_read_v1(LONG *out) {
    out[0]=InterlockedCompareExchange(&report,0,0);
    out[1]=InterlockedCompareExchange(&generated,0,0);
    out[2]=InterlockedCompareExchange(&late,0,0);
    out[3]=InterlockedCompareExchange(&protected_pairs,0,0);
    out[4]=InterlockedCompareExchange(&last_us,0,0);
}

static void publish(int phase,int height,int factor) {
    InterlockedExchange(&report,phase|(factor<<8)|(height<<12));
}
static void reset_metrics(void) {
    InterlockedExchange(&generated,0);
    InterlockedExchange(&late,0);
    InterlockedExchange(&protected_pairs,0);
    InterlockedExchange(&last_us,0);
}
