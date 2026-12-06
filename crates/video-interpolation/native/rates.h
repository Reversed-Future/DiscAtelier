#pragma once
// Three-bit control codes, never worker multipliers.
enum { FIXED_30=5, FIXED_60=6, FIXED_120=7 };
static int fixed_fps(int code) {
    switch(code) {
        case FIXED_30: return 30;
        case FIXED_60: return 60;
        case FIXED_120: return 120;
        default: return 0;
    }
}
