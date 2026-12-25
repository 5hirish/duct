# Fixtures for the recorder's tests

`one.mp4` (one second) and `two.mp4` (two seconds) are what `join.rs` joins in
its tests: a red square crossing a dark 128 by 128 picture at 30 frames a
second, with a 440 Hz tone. Both were made here, on a Mac, with ffmpeg driving
Apple's own encoders, which are the ones the recorder's files come from:

```bash
ffmpeg -f lavfi -i "color=c=0x1c1917:s=128x128:r=30:d=1,drawbox=x=t*40:y=48:w=32:h=32:c=0xff5f52:t=fill" \
  -f lavfi -i "sine=f=440:r=48000:d=1" \
  -c:v h264_videotoolbox -b:v 20k -g 30 -c:a aac_at -b:a 64k -ac 1 -shortest one.mp4
```

`two.mp4` is the same with `d=2`. Nothing in them is anybody else's.
