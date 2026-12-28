The Video360 test uses two silent, 2:1 panoramic VP9 streams. Both are generated
from a color pattern, without any source footage. To recreate the segments in an
empty directory with FFmpeg (the checked-in manifest shares one segment template):

```sh
ffmpeg -f lavfi -i 'color=teal:s=2160x1080:r=2:d=4,drawbox=y=ih/2:w=iw:h=ih/2:color=navy:t=fill' \
  -map 0:v -map 0:v -filter:v:0 scale=960:480 -c:v libvpx-vp9 -b:v:0 300k -b:v:1 2M \
  -adaptation_sets 'id=0,streams=v' -init_seg_name 'init-$RepresentationID$.webm' \
  -media_seg_name 'video-$RepresentationID$.webm' -f dash manifest.mpd
```
