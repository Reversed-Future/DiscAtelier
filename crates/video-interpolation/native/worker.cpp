#include "engine.hpp"
#include "benchmark.hpp"

// Never take the second member of a pair before the first has populated
// the device cache, even if both submissions race this scan.
static RifeSlot *next_job(RifeQueue &queue,int64_t expected) {
    for(auto &job:queue.jobs) {
        if(InterlockedCompareExchange(&job.state,0,0)==QUEUED && job.sequence==expected)
            return &job;
    }
    return nullptr;
}

static int run(RifeQueue &queue, HANDLE parent, HANDLE wake) {
    int gpu=ncnn::get_default_gpu_index();
    if(gpu<0 || !ncnn::get_gpu_device(gpu)) return 3;
    Engine engine(gpu);
    if(!engine.init()) return 4;
    FILE *trace=nullptr;
    if(GetEnvironmentVariableW(L"DISCATELIER_RIFE_TRACE",nullptr,0)) {
        wchar_t file[64];
        swprintf(file,64,L"inference-%lu.csv",GetCurrentProcessId());
        trace=_wfopen(file,L"w");
    }
    if(queue.warm_height && !engine.warm(queue.jobs[0],queue.warm_height,queue.warm_depth))
        return 6;
    if(queue.warm_height) {
        auto &job=queue.jobs[0];
        job.factor=3;
        job.fraction[0]=0.3f; job.fraction[1]=0.7f;
        job.shared_motion=1;
        if(!engine.process(job)) return 6;
    }
    for(auto &job:queue.jobs) InterlockedExchange(&job.state,IDLE);
    HANDLE waits[]={parent,wake};
    InterlockedExchange(&queue.phase,IDLE);
    int64_t expected=1;
    while(!InterlockedCompareExchange(&queue.stop,0,0) && WaitForSingleObject(parent,0)==WAIT_TIMEOUT) {
        auto *job=next_job(queue,expected);
        if(!job) {
            if(WaitForMultipleObjects(2,waits,FALSE,INFINITE)!=WAIT_OBJECT_0+1) break;
            continue;
        }
        ++expected;
        InterlockedExchange(&job->state,RUNNING);
        job->queue_ms=(monotonic_us()-job->posted)/1000.;
        if(!engine.process(*job)) return 6;
        if(trace) fprintf(trace,"%lld,%d,%.3f,%.3f,%.3f,%.3f,%.3f,%d,%d,%lld,%lld\n",
            (long long)job->pts,job->height,job->inference_ms,job->total_ms,job->input_ms,
            job->output_ms,job->queue_ms,job->factor,engine.accelerated(),
            (long long)job->sequence,(long long)job->epoch);
        InterlockedExchange(&job->state,DONE);
    }
    if(trace) fclose(trace);
    return 0;
}

int wmain(int argc, wchar_t **argv) {
    if (argc==2 && !wcscmp(argv[1],L"--benchmark")) {
        ncnn::create_gpu_instance();
        int result=benchmark();
        ncnn::destroy_gpu_instance();
        return result;
    }
    if (argc != 4 || wcscmp(argv[3],L"queue-v5")) return 1;
    HANDLE parent = OpenProcess(SYNCHRONIZE, FALSE, wcstoul(argv[1], nullptr, 10));
    HANDLE mapping = OpenFileMappingW(FILE_MAP_ALL_ACCESS, FALSE, argv[2]);
    auto eventName = std::wstring(argv[2]) + L"-wake";
    HANDLE wake = OpenEventW(SYNCHRONIZE, FALSE, eventName.c_str());
    if (!parent || !mapping || !wake) return 2;
    auto *slot = static_cast<RifeQueue*>(MapViewOfFile(mapping,FILE_MAP_ALL_ACCESS,0,0,sizeof(RifeQueue)));
    if (!slot) return 2;
    int rc = 7;
    try {
        ncnn::create_gpu_instance();
        rc = run(*slot,parent,wake);
        ncnn::destroy_gpu_instance();
    } catch (...) { rc = 8; }
    if (rc) InterlockedExchange(&slot->phase,FAILED);
    UnmapViewOfFile(slot);
    CloseHandle(wake); CloseHandle(mapping); CloseHandle(parent);
    return rc;
}
