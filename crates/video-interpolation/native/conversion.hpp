#pragma once
#include "slot.h"
#include <algorithm>
#include <vector>
#include "mat.h"

// Limited range BT.709. Preserve the original VLC pictures, including 10-bit
// samples. Only the inferred picture passes through the 8-bit BGR network.
class Conversion {
    const int width,height,pixels;
    std::vector<unsigned char> full;
public:
    Conversion(int w,int h):width(w),height(h),pixels(w*h),full(pixels*3) {}
    template<class T> void down(const unsigned char *input, unsigned char *out, int w, int h) {
        const auto *y = reinterpret_cast<const T *>(input);
        const auto *u = y + pixels, *v = u + pixels / 4;
        constexpr int shift = sizeof(T) == 2 ? 2 : 0;
        #pragma omp parallel for num_threads(4) schedule(static)
        for (int j = 0; j < height; ++j) {
            for (int i = 0; i < width; ++i) {
                int p = j * width + i, c = j / 2 * (width / 2) + i / 2;
                int l = ((y[p] >> shift) - 16) * 298 + 128;
                int d = (u[c] >> shift) - 128, e = (v[c] >> shift) - 128;
                full[3*p] = std::clamp((l + 541*d) >> 8, 0, 255);
                full[3*p+1] = std::clamp((l - 55*d - 136*e) >> 8, 0, 255);
                full[3*p+2] = std::clamp((l + 459*e) >> 8, 0, 255);
            }
        }
        ncnn::resize_bilinear_c3(full.data(),width,height,out,w,h);
    }
    template<class T> void up(const unsigned char *in, unsigned char *output, int w, int h) {
        ncnn::resize_bilinear_c3(in,w,h,full.data(),width,height);
        auto *y = reinterpret_cast<T *>(output);
        auto *u = y + pixels, *v = u + pixels/4;
        constexpr int shift = sizeof(T) == 2 ? 2 : 0;
        #pragma omp parallel for num_threads(4) schedule(static)
        for (int j = 0; j < height; j += 2) {
            for (int i = 0; i < width; i += 2) {
                int blue=0, green=0, red=0;
                for (int k : {0, 1, int(width), width+1}) {
                    int p = j*width+i+k;
                    int b=full[3*p], g=full[3*p+1], r=full[3*p+2];
                    blue+=b; green+=g; red+=r;
                    y[p] = (16 + ((47*r+157*g+16*b+128)>>8)) << shift;
                }
                int c=j/2*(width/2)+i/2;
                u[c] = (128 + ((112*blue-86*green-26*red+512)>>10)) << shift;
                v[c] = (128 + ((112*red-102*green-10*blue+512)>>10)) << shift;
            }
        }
    }
};
