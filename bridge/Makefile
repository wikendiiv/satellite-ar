VENDOR  := vendor/macos-arm64
CFLAGS  := -std=c11 -O2 -Wall -Wextra -I$(VENDOR)/include
# libglasses は同じフォルダの libcarina_vio を dlopen するので、vendor の dylib はまとめて置いたまま参照する。
LDFLAGS := -L$(VENDOR)/aarch64 -lglasses -framework IOKit -framework CoreFoundation \
           -Wl,-rpath,@executable_path/../$(VENDOR)/aarch64

all: build/posecap build/posebridge

build/%: %.c carina.c carina.h
	@mkdir -p build
	$(CC) $(CFLAGS) -o $@ $< carina.c $(LDFLAGS)

# グラスなし（--fake）でブリッジの WebSocket まわりを確かめる。
test: build/posebridge
	node tools/ws-check.mjs

clean:
	rm -rf build

.PHONY: all test clean
