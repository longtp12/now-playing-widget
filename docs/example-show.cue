REM Example cue sheet for cue mode: upload it in /cue/control to try things out.
REM INDEX 01 times are minutes:seconds:frames (75 frames per second) into the show video.
TITLE "Example Show"
PERFORMER "Various Artists"
FILE "show.mp4" MP4
  TRACK 01 AUDIO
    TITLE "Opening Song"
    PERFORMER "First Artist"
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "Second Song"
    PERFORMER "Second Artist"
    REM SCENE "Scene"
    INDEX 01 00:30:00
  TRACK 03 AUDIO
    TITLE "MC talk"
    REM BLANK
    INDEX 01 00:50:00
  TRACK 04 AUDIO
    TITLE "Closing Song"
    INDEX 01 01:05:37
