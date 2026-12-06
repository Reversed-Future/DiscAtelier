#pragma once
#include "slot.h"
#include <wchar.h>
#include <bcrypt.h>

typedef struct {
    HANDLE process, mapping, wake, launcher;
    RifeQueue *queue;
    wchar_t program_dir[MAX_PATH], model_dir[MAX_PATH];
    int height, depth;
    int64_t launch_us;
} Worker;

// The worker fields are only read after joining the launcher. A slow
// CreateProcessW must never hold up VLC's first video output callback.
static bool launching(Worker *w, DWORD wait) {
    if(!w->launcher) return false;
    if(WaitForSingleObject(w->launcher,wait)!=WAIT_OBJECT_0) return true;
    CloseHandle(w->launcher);
    w->launcher=NULL;
    return false;
}

static void shutdown_worker(Worker *w) {
    launching(w,INFINITE);
    if (w->process) {
        InterlockedExchange(&w->queue->stop, 1);
        SetEvent(w->wake);
        if (WaitForSingleObject(w->process, 1500) == WAIT_TIMEOUT)
            TerminateProcess(w->process, 9);
        CloseHandle(w->process);
    }
    if (w->queue) UnmapViewOfFile(w->queue);
    if (w->wake) CloseHandle(w->wake);
    if (w->mapping) CloseHandle(w->mapping);
}

static bool spawn(Worker *w, const wchar_t *dir, const wchar_t *models, int height, int depth) {
    wchar_t name[96], wake[104], cmd[192], path[MAX_PATH];
    unsigned long long nonce[2];
    if (!dir || wcslen(dir) > MAX_PATH-32 ||
        BCryptGenRandom(NULL,(PUCHAR)nonce,sizeof(nonce),BCRYPT_USE_SYSTEM_PREFERRED_RNG)) return false;
    swprintf(name,96,L"Local\\DiscRife-%016llx%016llx",nonce[0],nonce[1]);
    swprintf(wake,104,L"%ls-wake",name);
    swprintf(path,MAX_PATH,L"%ls\\atelier-rife.exe",dir);
    swprintf(cmd,192,L"atelier-rife.exe %lu %ls queue-v5",GetCurrentProcessId(),name);
    w->mapping = CreateFileMappingW(INVALID_HANDLE_VALUE,NULL,PAGE_READWRITE,0,sizeof(RifeQueue),name);
    if (!w->mapping || GetLastError()==ERROR_ALREADY_EXISTS) return false;
    w->queue = MapViewOfFile(w->mapping,FILE_MAP_ALL_ACCESS,0,0,sizeof(RifeQueue));
    w->wake = CreateEventW(NULL,FALSE,FALSE,wake);
    if (!w->queue || !w->wake || GetLastError()==ERROR_ALREADY_EXISTS) return false;
    w->queue->warm_height=height;
    w->queue->warm_depth=depth;
    STARTUPINFOW si = {.cb=sizeof(si)};
    PROCESS_INFORMATION pi;
    if (!CreateProcessW(path,cmd,NULL,NULL,FALSE,CREATE_NO_WINDOW,NULL,models,&si,&pi)) return false;
    CloseHandle(pi.hThread);
    w->process=pi.hProcess;
    return true;
}

static DWORD WINAPI launch_thread(LPVOID data) {
    Worker *w=data;
    int64_t start=monotonic_us();
    bool ok=spawn(w,w->program_dir,w->model_dir,w->height,w->depth);
    w->launch_us=monotonic_us()-start;
    return ok?0:1;
}

static bool launch_worker(Worker *w,const wchar_t *dir,const wchar_t *models,int height,int depth) {
    if(wcslen(dir)>=MAX_PATH || wcslen(models)>=MAX_PATH) return false;
    wcscpy(w->program_dir,dir);
    wcscpy(w->model_dir,models);
    w->height=height;
    w->depth=depth;
    w->launcher=CreateThread(NULL,0,launch_thread,w,0,NULL);
    return w->launcher!=NULL;
}
