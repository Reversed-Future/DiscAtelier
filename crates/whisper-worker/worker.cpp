// Isolated resident Whisper worker. stdin: sample count, offset ms, mono S16.
// stdout: one device line, then one byte-preserving JSON record per request.
#include <whisper.h>
#include <ggml-backend.h>
#include <algorithm>
#include <cstdio>
#include <filesystem>
#include <fcntl.h>
#include <io.h>
#include <vector>
#include <string>
#include <windows.h>

static void quoted(const char *s) {
    putchar('"');
    for (; *s; ++s) {
        unsigned char c = *s;
        if (c < 32) printf("\\u%04x", c);
        else {
            if (c == '"' || c == '\\') putchar('\\');
            putchar(c);
        }
    }
    putchar('"');
}
static void offsets(int64_t t0, int64_t t1) {
    printf("\"offsets\":{\"from\":%lld,\"to\":%lld}", std::max<int64_t>(0,t0)*10, std::max<int64_t>(0,t1)*10);
}
static void result(whisper_context *ctx) {
    printf("{\"transcription\":[");
    for (int i=0; i<whisper_full_n_segments(ctx); ++i) {
        if (i) putchar(',');
        printf("{\"text\":");
        quoted(whisper_full_get_segment_text(ctx,i));
        putchar(',');
        offsets(whisper_full_get_segment_t0(ctx,i),whisper_full_get_segment_t1(ctx,i));
        printf(",\"tokens\":[");
        bool first=true;
        for (int j=0;j<whisper_full_n_tokens(ctx,i);++j) {
            auto t=whisper_full_get_token_data(ctx,i,j);
            if (t.id >= whisper_token_eot(ctx)) continue;
            if (!first) putchar(',');
            first=false;
            printf("{\"text\":");
            quoted(whisper_full_get_token_text(ctx,i,j));
            if (t.t0>=0 && t.t1>=t.t0) { putchar(','); offsets(t.t0,t.t1); }
            putchar('}');
        }
        printf("]}");
    }
    puts("]}");
    fflush(stdout);
}

// Run in the CPU-only executable so rejecting a block never starts Vulkan.
static int detect(const char *model) {
    auto p = whisper_vad_default_context_params();
    p.use_gpu = false;
    p.n_threads = 1;
    auto ctx = whisper_vad_init_from_file_with_params(model, p);
    if (!ctx) return 4;
    puts("Silero");
    fflush(stdout);
    uint32_t header[2];
    while (fread(header, sizeof header, 1, stdin) == 1) {
        if (!header[0] || header[0] > 16000*14 || header[1]) return 5;
        std::vector<int16_t> raw(header[0]);
        if (fread(raw.data(), sizeof(int16_t), raw.size(), stdin) != raw.size()) return 6;
        std::vector<float> pcm(raw.size());
        std::transform(raw.begin(), raw.end(), pcm.begin(), [](int16_t v){return v/32768.f;});
        if (!whisper_vad_detect_speech(ctx, pcm.data(), static_cast<int>(pcm.size()))) return 7;
        const auto probs = whisper_vad_probs(ctx);
        const int n = whisper_vad_n_probs(ctx);
        if (!probs || !n) return 8;
        // Keep the entire window even for short utterances, preserving timestamps.
        bool speech = false;
        for (int i = 0; i < n; ++i) {
            if (probs[i] >= 0.65f || (i && probs[i-1] >= 0.35f && probs[i] >= 0.35f)) {
                speech = true;
                break;
            }
        }
        if (speech) {
            // One flag per Silero analysis frame, on the original PCM timeline.
            fputs("speech:", stdout);
            for (int i = 0; i < n; ++i) putchar(probs[i] >= 0.35f ? '1' : '0');
            putchar('\n');
        } else {
            puts("quiet");
        }
        fflush(stdout);
    }
    whisper_vad_free(ctx);
    return 0;
}

int wmain(int argc, wchar_t **argv) {
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
    if (argc!=4) return 2;
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
    const auto model=std::filesystem::path(argv[1]).u8string();
    if (std::wstring(argv[3])==L"vad") return detect(model.c_str());
    const auto language=std::filesystem::path(argv[2]).u8string();
    auto params=whisper_context_default_params();
    const std::wstring mode(argv[3]);
    const bool anime = mode == L"anime-gpu" || mode == L"anime-cpu";
    params.use_gpu = mode == L"gpu" || mode == L"anime-gpu";
    std::string device="CPU";
    if (params.use_gpu) {
        int index=0;
        for (size_t i=0;i<ggml_backend_dev_count();++i) {
            auto d=ggml_backend_dev_get(i);
            auto type=ggml_backend_dev_type(d);
            if (type!=GGML_BACKEND_DEVICE_TYPE_GPU && type!=GGML_BACKEND_DEVICE_TYPE_IGPU) continue;
            params.gpu_device=index++;
            device=std::string("Vulkan · ")+ggml_backend_dev_description(d);
            if (type==GGML_BACKEND_DEVICE_TYPE_GPU) break;
        }
        if (!index) return 3;
    }
    auto ctx=whisper_init_from_file_with_params(model.c_str(),params);
    if (!ctx) return 4;
    puts(device.c_str());
    fflush(stdout);
    uint32_t header[2];
    while (fread(header,sizeof header,1,stdin)==1) {
        if (!header[0] || header[0]>16000*14 || header[1]>14000) return 5;
        std::vector<int16_t> raw(header[0]);
        if (fread(raw.data(),sizeof(int16_t),raw.size(),stdin)!=raw.size()) return 6;
        std::vector<float> pcm(raw.size());
        std::transform(raw.begin(),raw.end(),pcm.begin(),[](int16_t v){return v/32768.f;});
        auto p=whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
        p.language=language.c_str();
        p.n_threads=std::clamp<int>(GetActiveProcessorCount(ALL_PROCESSOR_GROUPS)/2,2,8);
        p.no_context=true;
        p.print_progress=p.print_realtime=p.print_timestamps=false;
        // Anime Whisper is trained for plain text. Predicting timestamp tokens
        // introduces junk prefixes. The caller supplies the utterance bounds.
        p.no_timestamps=anime;
        p.single_segment=anime;
        p.token_timestamps=!anime;
        p.offset_ms=header[1];
        p.greedy.best_of=1;
        p.suppress_nst=true;
        if (whisper_full(ctx,p,pcm.data(),static_cast<int>(pcm.size()))) return 7;
        result(ctx);
    }
    whisper_free(ctx);
    return 0;
}
