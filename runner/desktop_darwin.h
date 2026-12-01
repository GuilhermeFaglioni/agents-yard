#ifndef YARD_DESKTOP_DARWIN_H
#define YARD_DESKTOP_DARWIN_H

#include <stdint.h>

// Ponte nativa do desktop (passo 10, fatia 02). Só leitura de estado e injeção de eventos.
int yd_ax_trusted(void);
int yd_screen_access(void);
int yd_screen_size(double *w, double *h);
int yd_frontmost(char *bundle, int bl, char *name, int nl);
int yd_window_owner(double x, double y, char *bundle, int bl, char *name, int nl);
int yd_focus(int *secure, char *role, int rl);
void yd_mouse_click(double x, double y, int button);
void yd_mouse_up(int button, double x, double y);
void yd_key(int keycode, uint64_t flags, int down);
void yd_type_utf16(const uint16_t *chars, int n);
void yd_scroll(double x, double y, int dx, int dy);

#endif
