#!/usr/bin/perl

# Web Chord v1.1 - A CGI script to convert a ChordPro file to HTML
# Copyright 1998-2003 Martin Vilcans (martin@mamaviol.org)
# Substantial updates from Andrew@DeFaria.com
#
# CGI parameters:
#  chordpro - Filename or full path to the ChordPro file.
#  setlist  - (Optional) Filename of the setlist this song came from.
#  songidx  - (Optional) 0-based index of the song within the setlist.
#  debug    - (Optional) Set to 1 to enable debug output.
#
# History:
# 1998-07-20 Version 1.0
# 2003-08-03 Version 1.1 Uses stylesheets
# 2014-02-05 Added things particular to my implementation of Songbook at
#            https://defaria.com/songbook
# 2025-05-04 Version 2.0: Integrated setlist navigation (Prev/Next buttons),
#            OO CGI style. Added music file path handling, HTML escaping, and
#            other improvements
use strict;
use warnings;

use CGI;
use CGI::Carp qw (fatalsToBrowser);
use File::Basename;
use File::Spec;
use Cwd 'abs_path';
use HTML::Entities;
use Encode qw();
use POSIX qw(strftime);

binmode STDOUT, ':encoding(UTF-8)';

my $base_dir = "/opt/songbook";
my $song_dir = $base_dir;

my $list_dir = $base_dir;

my $music_base_dir = "/opt/songbook/Music";
my $music_web_path = "/Music";
my $upstream_sync_url = $ENV{SONGBOOK_UPSTREAM_SYNC_URL}
  || ((-d "/Music") ? "http://127.0.0.1/songbook/sync.php" : "https://earth.defariahome.com/songbook/sync.php");

my $q = CGI->new;

my $debug               = $q->param ('debug');
my $song_filename_param = $q->param ('chordpro');
my $setlist_name_param  = $q->param ('setlist');
my $song_index_param    = $q->param ('songidx');

my $title;
my $infile;

sub decode_utf8_safe ($) {
  my ($bytes) = @_;
  return $bytes unless defined $bytes;
  return $bytes if Encode::is_utf8 ($bytes);
  my $decoded = eval {Encode::decode ('UTF-8', $bytes, Encode::FB_CROAK)};
  return $decoded if defined $decoded;
  return Encode::decode ('cp1252', $bytes);
}    # decode_utf8_safe

sub debug ($) {
  my ($msg) = @_;
  return unless $debug;

  print "DEBUG: " . HTML::Entities::encode_entities ($msg) . "<br>";
}    # debug

sub warning ($) {
  my ($msg) = @_;

  print "WARNING: " . HTML::Entities::encode_entities ($msg) . "<br>";
}    # warning

sub error {
  my ($msg) = @_;
  print $q->header (
    -type   => 'text/html',
    -status => '500 Internal Server Error'
  );
  print $q->start_html (-title => 'Web Chord: Error');
  print $q->h1         ('Error');
  print $q->p (HTML::Entities::encode_entities ($msg));    # Escape message
  print $q->end_html;
  exit;
}    # error

sub trim {
  my $s = shift;
  return $s unless defined $s;
  $s =~ s/^\s+|\s+$//g;
  return $s;
}    # trim

# Custom JavaScript string escaper to avoid dependency on newer CGI.pm versions.
sub escape_javascript {
  my $str = shift;
  return '' unless defined $str;

  # Escape backslashes first, then other special characters.
  $str =~ s/\\/\\\\/g;
  $str =~ s/'/\\'/g;
  $str =~ s/"/\\"/g;
  $str =~ s/\n/\\n/g;
  $str =~ s/\r/\\r/g;
  return $str;
}    # escape_javascript

# Searches priority folders and base directory, case-insensitively.
sub find_actual_song_path {
  my ($base_search_dir, $filename) = @_;
  debug (
"[find_actual_song_path] Searching for '$filename' starting from '$base_search_dir'"
  );
  return undef unless defined $filename && $filename ne '';
  my $lower_filename = lc ($filename);
  my @dirs_to_search;
  my @priority_folders = ('Rob', 'Bluegrass', 'XMAS');
  push @dirs_to_search,
    map {File::Spec->catdir ($base_search_dir, $_)} @priority_folders;
  push @dirs_to_search, $base_search_dir;
  debug (
    "[find_actual_song_path] Search paths: " . join (", ", @dirs_to_search));

  foreach my $dir (@dirs_to_search) {
    next unless -d $dir;
    opendir my $dh, $dir
      or do {warn "Cannot open directory '$dir': $!"; next;};
    debug ("[find_actual_song_path] Checking dir '$dir'");
    while (my $entry = readdir $dh) {
      if (lc ($entry) eq $lower_filename) {
        my $found_path = File::Spec->catfile ($dir, $entry);
        if (-f $found_path && -r _) {
          closedir $dh;
          debug ("[find_actual_song_path] Found match: '$found_path'");
          return $found_path;
        } else {
          debug (
"[find_actual_song_path] Found matching name '$entry' but not a readable file."
          );
        }
      } ## end if (lc ($entry) eq $lower_filename)
    } ## end while (my $entry = readdir...)
    closedir $dh;
  } ## end foreach my $dir (@dirs_to_search)
  debug ("[find_actual_song_path] Did not find '$filename' in search paths.");
  return undef;
}    # find_actual_song_path

sub musicFileExists ($) {
  my ($base_title) = @_;
  debug ("ENTER musicFileExists ($base_title)");
  return 1 if -r File::Spec->catfile ($music_base_dir, "$base_title.mp3");
  return 1 if -r File::Spec->catfile ($music_base_dir, "$base_title.flac");
  debug ("No music file found for $base_title");
  return 0;
}    # musicFileExists

sub updateMusicpath ($$) {
  my ($chopro_content, $song_filepath) = @_;
  return;
  my $base_title = fileparse ($song_filepath, qr/\.[^.]*$/);
  return unless musicFileExists ($base_title);
  debug ("Music file exists for $base_title");
  if ($chopro_content =~ /\{musicpath:.*\}/i) {
    debug ("Music path already exists in $song_filepath");
    return;
  }
  debug ("Music path missing, attempting to append to $song_filepath");
  my $music_ext =
    (-r File::Spec->catfile ($music_base_dir, "$base_title.mp3"))
    ? "mp3"
    : "flac";
  my $music_path_line = "{musicpath:$music_web_path/$base_title.$music_ext}\n";
  my $songfile_fh;
  unless (open $songfile_fh, '>>:encoding(UTF-8)', $song_filepath) {
    my $err_msg = "Unable to open $song_filepath for append - $!";
    $err_msg .=
"<br><br>This usually means the web server user (e.g., www-data) needs write permission on the file.";
    $err_msg .= "<br>Please notify the administrator.";
    warning ($err_msg);
    return;
  } ## end unless (open $songfile_fh,...)
  print $songfile_fh $music_path_line;
  close $songfile_fh;
  debug ("Appended music path: $music_path_line");
  return;
}    # updateMusicpath

sub find_prev_valid_index {
  my ($songs_ref, $current_index) = @_;
  for (my $i = $current_index - 1; $i >= 0; $i--) {
    return $i if defined $songs_ref->[$i];
  }
  return undef;
}    # find_prev_valid_index

sub find_next_valid_index {
  my ($songs_ref, $current_index) = @_;
  my $last_index = $#{$songs_ref};
  for (my $i = $current_index + 1; $i <= $last_index; $i++) {
    return $i if defined $songs_ref->[$i];
  }
  return undef;
}    # find_next_valid_index

# --- Navigation Helper Subroutines (Ported from songbook.php) ---
sub get_artist_from_file {
  my ($file) = @_;
  return "" unless -r $file;
  open my $fh, '<:raw', $file or return "";
  my $content = decode_utf8_safe (do {local $/; <$fh>});
  close $fh;
  if ($content =~ /\{(?:st|subtitle):\s*(.*)\}/i) {
    return trim ($1);
  }
  return "";
} ## end sub get_artist_from_file

sub get_all_artists {
  my ($dir) = @_;
  my %artists;
  my @files = glob ("$dir/*.pro");
  foreach my $file (@files) {
    my $artist = get_artist_from_file ($file);
    $artists{$artist} = 1 if $artist ne "";
  }
  my @sorted_artists = sort keys %artists;
  return \@sorted_artists;
} ## end sub get_all_artists

sub get_all_sets {
  my ($dir)       = @_;
  my @files       = glob ("$dir/*.lst");
  my @sorted_sets = sort @files;
  return \@sorted_sets;
} ## end sub get_all_sets

sub get_all_songs {
  my ($dir)        = @_;
  my @files        = glob ("$dir/*.pro");
  my @sorted_songs = sort @files;
  return \@sorted_songs;
} ## end sub get_all_songs

# ------------------------------------------------------------------

my @MAJOR_KEY_NAMES = (
  'C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'
);
my @MINOR_KEY_NAMES = (
  'Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'
);

sub note_to_pitch_class {
  my ($letter, $acc) = @_;
  return undef unless defined $letter;
  my %naturals = (
    C => 0,
    D => 2,
    E => 4,
    F => 5,
    G => 7,
    A => 9,
    B => 11,
  );
  my $u = uc ($letter);
  return undef unless exists $naturals{$u};
  my $offset = 0;
  if (defined $acc && $acc ne '') {
    if ($acc eq '#' || $acc eq "\x{266f}" || $acc eq "\xe2\x99\xaf") {
      $offset = 1;
    } elsif ($acc eq 'b' || $acc eq "\x{266d}" || $acc eq "\xe2\x99\xad") {
      $offset = -1;
    } else {
      return undef;
    }
  }
  return ($naturals{$u} + $offset + 12) % 12;
}    # note_to_pitch_class

sub parse_key {
  my ($raw_key) = @_;
  return undef unless defined $raw_key;
  my $trimmed = trim ($raw_key);
  return undef if $trimmed eq '';
  if ($trimmed =~ /^([A-Ga-g])([#b]?)\s*(m|min|minor|mi|-|maj|major)?$/) {
    my ($letter, $acc, $mode) = ($1, $2 // '', lc ($3 // ''));
    my $pc = note_to_pitch_class ($letter, $acc);
    return undef unless defined $pc;
    my $is_minor = (
         $mode eq 'm'
      || $mode eq 'min'
      || $mode eq 'minor'
      || $mode eq 'mi'
      || $mode eq '-'
    ) ? 1 : 0;
    return {pitch_class => $pc, is_minor => $is_minor};
  }
  return undef;
}    # parse_key

sub infer_key_from_chopro {
  my ($chopro_content) = @_;
  return '' unless defined $chopro_content;
  my $in_tab = 0;
  for my $line (split /\r?\n/, $chopro_content) {
    if ($line =~ /^\s*\{\s*(sot|start_of_tab)\s*\}/i) {
      $in_tab = 1;
      next;
    } elsif ($line =~ /^\s*\{\s*(eot|end_of_tab)\s*\}/i) {
      $in_tab = 0;
      next;
    }
    next if $in_tab;
    next if $line =~ /^\s*\{.*\}\s*$/;
    next if $line =~ /^\s*#/;

    while ($line =~ /\[([^\]]+)\]/g) {
      my $bracket = $1;
      for my $cand (split /(?:\s+|[|,])+/, $bracket) {
        next if $cand eq '';
        my $unwrapped = $cand;
        if (length ($unwrapped) >= 3 && $unwrapped =~ /^\(([^()]+)\)$/) {
          $unwrapped = $1;
        }
        my $main_part = $unwrapped;
        if ($main_part =~ m{^(.*)/([A-G][#b]?)$}) {
          $main_part = $1;
        }
        next unless $main_part =~ /^([A-G])([#b]?)(.*)$/;
        my ($root_letter, $root_acc, $quality) = ($1, $2 // '', $3 // '');
        next
          unless $quality eq ''
          || $quality =~ /^(?:maj|min|m|M|dim|aug|sus|add|no|[0-9+\-*\/()b#])+$/;
        next unless defined note_to_pitch_class ($root_letter, $root_acc);
        my $is_minor = 0;
        if ( $quality ne ''
          && $quality !~ /^(?:maj)/i
          && $quality !~ /^M/
          && ($quality =~ /^m/ || $quality =~ /^min/i || $quality =~ /^-/))
        {
          $is_minor = 1;
        }
        return $root_letter . $root_acc . ($is_minor ? 'm' : '');
      }
    }
  }
  return '';
}    # infer_key_from_chopro

# Takes ChordPro content string and the original filepath
# Returns a list: ($metadata_hashref, $html_string)
sub chopro2html {
  my ($chopro_content, $song_filepath) = @_;

  my $escaped_content = HTML::Entities::encode_entities ($chopro_content, '<>&"\'');

  my %meta = (
    title  => decode_utf8_safe (scalar fileparse ($song_filepath, qr/\.[^.]*$/)),    # Default title
    artist => "Unknown",
  );
  my $html_output = "";

  if ($chopro_content =~ /^\{(?:t|title):\s*(.+?)\s*\}/mi) {
    $meta{title} = trim ($1);
  }
  if ($chopro_content =~ /^\{(?:st|subtitle):\s*(.+?)\s*\}/mi) {
    $meta{artist} = trim ($1);
  }
  if ($chopro_content =~ /^\s*\{(?:key|k):\s*(.+?)\s*\}/mi) {
    $meta{key} = trim ($1);
  }
  if ($chopro_content =~ /^\s*\{(?:audiokey|audio_key):\s*(.+?)\s*\}/mi) {
    $meta{audiokey} = trim ($1);
  }
  if (!defined $meta{key} || $meta{key} eq '' || !defined parse_key ($meta{key})) {
    my $inferred_key = infer_key_from_chopro ($chopro_content);
    if ($inferred_key ne '') {
      $meta{key} = $inferred_key;
    }
  }
  if ($chopro_content =~ /^\{capo:\s*(.+?)\s*\}/mi) {
    $meta{capo} = trim ($1);
  }
  my @notes;
  while ($chopro_content =~ /^\s*\{note:\s*(.+?)\s*\}/mig) {
    my $n = trim ($1);
    push @notes, $n if $n ne '';
  }
  $meta{notes} = \@notes;
  if ($chopro_content =~ /^\s*\{musicpath:\s*(.+?)\s*\}/mi) {
    $meta{musicpath} = trim ($1);
  }

  my $mode     = 0;    # 0=lyrics, 1=chorus, 2=tab, 3=chorus_tab
  my @lClasses = ('lyrics', 'lyrics_chorus', 'lyrics_tab', 'lyrics_chorus_tab');
  my @cClasses = ('chords', 'chords_chorus', 'chords_tab', 'chords_chorus_tab');

  # Split both original and escaped content to compare
  my @original_lines = split /\n/, $chopro_content;
  my @escaped_lines  = split /\n/, $escaped_content;

  # Process lines using an index to access both original and escaped versions
  for my $i (0 .. $#original_lines) {
    my $original_line = $original_lines[$i];
    my $line = $escaped_lines[$i];    # This is the escaped line we'll process

    # Check the *original* line content for metadata directives we want to hide.
    if ($original_line =~
/^\s*\{(?:t|title|st|subtitle|duration|key|k|audiokey|audio_key|capo|note|musicpath|tuning|metronome):.*\}\s*$/i
      )
    {
      debug ("Skipping metadata directive: $original_line");
      next;
    } ## end if ($original_line =~ ...)

    # --- Handle Comment Directives (using original line) ---
    elsif ($original_line =~ /^\s*\{(?:c|comment):\s*(.*?)\s*\}\s*$/i) {
      my $comment_text = trim ($1);

      # Escape the extracted comment text *itself* to prevent HTML injection
      my $escaped_comment = HTML::Entities::encode_entities ($comment_text, '<>&"\'');

      # Wrap in a div with a specific class for styling (e.g., make it
      # italic/blue in CSS)
      $html_output .= "<div class=\"comment\">$escaped_comment</div>\n";
      debug ("Formatting comment directive: $original_line");
      next;
    } ## end elsif ($original_line =~ ...)

    # --- Handle Chorus/Tab Environment Directives (using original line) ---
    # These change the $mode but don't output the directive line itself
    elsif ($original_line =~ /^\s*\{\s*(soc|start_of_chorus)\s*\}/i) {
      $mode |= 1;    # Set chorus bit
      debug ("Entering chorus mode");
      next;
    } elsif ($original_line =~ /^\s*\{\s*(eoc|end_of_chorus)\s*\}/i) {
      $mode &= ~1;    # Clear chorus bit
      debug ("Exiting chorus mode");
      next;
    } elsif ($original_line =~ /^\s*\{\s*(sot|start_of_tab)\s*\}/i) {
      $mode |= 2;     # Set tab bit
      debug ("Entering tab mode");
      next;
    } elsif ($original_line =~ /^\s*\{\s*(eot|end_of_tab)\s*\}/i) {
      $mode &= ~2;    # Clear tab bit
      debug ("Exiting tab mode");
      next;
    }

    if ($line =~ /^\s*\{&lt;(.*)&gt;}\s*$/) {    # Match escaped { }
          # This block is unlikely to work reliably after escaping.
      $html_output .= "<!-- Escaped command potentially skipped: $line -->\n";
    }

    # Handle comments starting with # (also tricky after escaping)
    elsif ($line =~ /^\s*#(.+)/) {

   # This will only match lines literally starting with # in the escaped output.
      $html_output .=
        "<!-- Escaped comment potentially skipped: " . trim ($1) . " -->\n";
    } ## end elsif ($line =~ /^\s*#(.+)/)

# This regex needs to find escaped brackets: &lt; and &gt; - which it won't.
# It currently checks for literal '[' which might exist if escaping failed or wasn't complete.
    elsif ($line =~ /\[/) {
      debug (
"Processing line with potential chords (using flawed escaped logic): $line"
      );

# This section attempts to parse the already-escaped line, which
# won't correctly identify chords like [C] (now &amp;lbrack;C&amp;rbrack; or similar).
# It will likely treat the line as mostly lyrics containing escaped characters.
      my (@chords, @lyrics);
      my $current_line = $line;          # Use the escaped line
      $current_line =~ s/\s/&nbsp;/g;    # Ensure spaces are non-breaking
      @chords = ("");
      @lyrics = ();

# This regex won't work correctly on escaped content like &amp;lbrack;...&amp;rbrack;
      while ($current_line =~ s/^(.*?)\[(.*?)\]//)  # Tries to match literal '['
      {
        push @lyrics, $1;
        my $chord =
          ($2 eq '\'|') ? '|' : $2;    # Chord content might be escaped entities
        push @chords, $chord;
      } ## end while ($current_line =~ s/^(.*?)\[(.*?)\]//...)
      push @lyrics, $current_line;     # Remaining part of the line
      if ($lyrics[0] eq "" && @lyrics > 1) {shift @chords; shift @lyrics;}

      my $temp_line_check = $line;
      $temp_line_check =~ s/\[.*?\]//g;  # Won't correctly remove escaped chords
      $temp_line_check =~ s/\s+//g;
      my $is_chord_only_line = ($temp_line_check eq '');

      # --- Generate table (based on potentially incorrect parsing) ---
      $html_output .=
"<table cellpadding=0 cellspacing=0 border=0 style='margin-bottom: 5px; border-collapse: collapse;'>";

      # Chord Row
      if (@chords > 1 || ($chords[0] ne '')) {
        $html_output .= "<tr>\n";
        for (my $j = 0; $j < @chords; $j++) {

          # *** Add bold tag if in chorus mode ***
          my $chord_content = $chords[$j];
          my $orig_chord_attr = '';
          if (!($mode & 2) && $chords[$j] ne '') {
            my $decoded_chord = $chords[$j];
            $decoded_chord =~ s/&nbsp;/ /g;
            $decoded_chord = HTML::Entities::decode_entities ($decoded_chord);
            $orig_chord_attr =
              ' data-orig-chord="'
              . HTML::Entities::encode_entities ($decoded_chord, '<>&"\'') . '"';
          }
          if ($mode & 1) {    # Check if chorus bit is set
            $chord_content = "<b>$chord_content</b>";
          }

          # Added padding: 0
          $html_output .=
"<td class=\"$cClasses[$mode]\"$orig_chord_attr style='text-align: left; padding: 0 10px 0 0;'>$chord_content</td>\n";
        } ## end for (my $j = 0; $j < @chords...)
        $html_output .= "</tr>\n";
      } ## end if (@chords > 1 || ($chords...))

# Lyric Row (generate ONLY if it's NOT a chord-only line - check might be flawed)
      unless ($is_chord_only_line) {
        $html_output .= "<tr>\n";
        for (my $j = 0; $j < @lyrics; $j++) {
          my $colspan =
            ($j < $#lyrics || @chords == @lyrics)
            ? 1
            : (@chords - @lyrics + 1);

      # Display whatever was parsed as lyrics (likely includes escaped entities)
          my $lyric_display =
            (($lyrics[$j] eq '') || ($lyrics[$j] eq '&nbsp;'))
            ? '&nbsp;'
            : $lyrics[$j];

          # *** Add bold tag if in chorus mode ***
          my $lyric_content = $lyric_display;
          if ($mode & 1) {    # Check if chorus bit is set
            $lyric_content = "<b>$lyric_content</b>";
          }

          # Added padding: 0
          $html_output .=
              "<td class=\"$lClasses[$mode]\""
            . ($colspan > 1 ? " colspan=$colspan" : "")
            . " style='padding: 0;'>$lyric_content</td>\n";   # Added padding: 0
        } ## end for (my $j = 0; $j < @lyrics...)
        $html_output .= "</tr>\n";
      } ## end unless ($is_chord_only_line)
      $html_output .= "</table>\n";

      # --- End flawed logic ---
    } ## end elsif ($line =~ /\[/) (])

    # Handle plain lyric lines (including those with escaped directives/chords)
    elsif ($line =~ /\S/) {    # If the line contains non-whitespace
      my $formatted_line = $line;       # Use the escaped line
      $formatted_line =~ s/\s/&nbsp;/g; # Ensure non-breaking spaces
                                        # *** Add bold tag if in chorus mode ***
      my $output_line = $formatted_line;
      if ($mode & 1) {                  # Check if chorus bit is set
        $output_line = "<b>$output_line</b>";
      }

      # Apply class based on current mode (chorus/tab)
      $html_output .= "<div class=\"$lClasses[$mode]\">$output_line</div>\n";
    } ## end elsif ($line =~ /\S/)

    # Handle blank lines
    else {
      # Don't output multiple <br> if mode is tab, just one is enough
      if ($mode & 2) {                  # Check if tab bit is set
        $html_output .= "<br>\n"
          unless $html_output =~ /<br>\n$/;    # Avoid consecutive breaks in tab
      } else {
        $html_output .= "<br>\n";
      }
    } ## end else [ if ($line =~ /^\s*\{&lt;(.*)&gt;}\s*$/)]
  } ## end for my $i (0 .. $#original_lines)

  return (\%meta, $html_output);
}    # chopro2html

# --- Validate Song File Parameter ---
unless (defined $song_filename_param) {
  error ("No 'chordpro' parameter specified.");
}

# --- Determine and Validate Song File Path ---
if ($song_filename_param =~ m{/}) {

  # If a path is provided, validate it's within the base directory
  my $real_song_base_dir = eval {abs_path ($base_dir)};
  my $real_song_path     = eval {abs_path ($song_filename_param)};
  unless ($real_song_base_dir
    && $real_song_path
    && $real_song_path =~ /^\Q$real_song_base_dir\E/
    && -f $real_song_path
    && -r _)
  {
    error ("Access denied, invalid path, or file not readable: "
        . $q->escapeHTML ($song_filename_param));
  } ## end unless ($real_song_base_dir...)
  $infile = $real_song_path;
  debug ("Using full path provided: $infile");
} else {

  # If only a filename is provided, search for it
  $infile = find_actual_song_path ($song_dir, $song_filename_param);
  unless (defined $infile) {
    error ("Song file not found: " . $q->escapeHTML ($song_filename_param));
  }
  debug ("Found song file via search: $infile");
} ## end else [ if ($song_filename_param...)]

# --- Read ChordPro File Content ---
my $chopro_content;
open my $file_fh, '<:raw', $infile
  or error ("Unable to open file \"$infile\" - $!");
{local $/ = undef; $chopro_content = decode_utf8_safe (<$file_fh>);}
close $file_fh;

# --- Declare Nav Variables (outside the conditional block) ---
my $nav_html             = '';
my $prev_link_html       = '';
my $next_link_html       = '';
my $setlist_js_block     = '';
my $next_song_url_for_js = '';    # Will hold the URL for the JS to use
my $current_playlist_num = '';    # 1-based playlist number for current song

# --- Generate Setlist Navigation HTML (Conditionally) ---
if ( defined $setlist_name_param
  && defined $song_index_param
  && $setlist_name_param ne ''
  && $song_index_param =~ /^\d+$/)
{
  debug (
"Setlist parameters detected (Set: $setlist_name_param, Idx: $song_index_param). Generating navigation."
  );

  # Basic validation of setlist name parameter
  if (
    $setlist_name_param    =~ m{[\\/]}    # Contains slashes
    || $setlist_name_param =~ m{\.\.}     # Contains '..'
    || $setlist_name_param !~ /\.lst$/i
    )    # Doesn't end with .lst (case-insensitive)
  {
    warning ("Invalid setlist name parameter received: "
        . $q->escapeHTML ($setlist_name_param));
  } else {
    my $setlist_path = File::Spec->catfile ($list_dir, $setlist_name_param);
    debug ("Attempting to read setlist: $setlist_path");
    if (-f $setlist_path && -r _) {
      my @all_song_paths_in_set;      # For JS array
      my @songs_in_list_filenames;    # Holds just the filenames found
      if (open my $setlist_fh, '<:raw', $setlist_path) {
        my $is_first_line = 1;
        while (my $line = <$setlist_fh>) {
          $line = decode_utf8_safe ($line);
          chomp $line;
          $line =~ s/\r$//;   # Remove potential Windows line ending
                              # Skip header line (assuming first line is header)
          if ($is_first_line) {$is_first_line = 0; next;}

          # Skip blank lines and comments
          next if $line =~ /^\s*$/ || $line =~ /^#/;

         # Extract song title (assuming format "Title - Artist" or just "Title")
          my $song_entry_title =
            ($line =~ /^(.*?)\s+-\s+.*/) ? trim ($1) : trim ($line);

          # Construct potential filename (adjust extension if needed)
          my $potential_filename = $song_entry_title . ".pro";

          # Find the actual path and check existence
          my $actual_song_file_path =
            find_actual_song_path ($song_dir, $potential_filename);

          if ($actual_song_file_path) {

            # Store the full path for the JS array
            push @all_song_paths_in_set, $actual_song_file_path;

            # Store the full path for the Prev/Next buttons as well
            push @songs_in_list_filenames, $actual_song_file_path;
            debug (
"Found '$actual_song_file_path' for setlist entry '$song_entry_title'"
            );
          } else {

            # Add undef placeholders to keep indices correct
            push @all_song_paths_in_set,   undef;
            push @songs_in_list_filenames, undef;
          } ## end else [ if ($actual_song_file_path)]
        } ## end while (my $line = <$setlist_fh>)
        close $setlist_fh;

        # --- Calculate Indices and Generate Links ---
        my $num_songs          = @songs_in_list_filenames;
        my $current_song_index = int ($song_index_param);
        $current_playlist_num  = ($current_song_index + 1) . '.';

        debug ("Setlist Check: num_songs = $num_songs");
        debug ("Setlist Check: current_song_index = $current_song_index");

        my $prev_idx = find_prev_valid_index (\@songs_in_list_filenames,
          $current_song_index);
        debug ("Prev Button Check: find_prev_valid_index returned "
            . ($prev_idx // 'undef'));

        if (defined $prev_idx) {
          my $prev_song_file = $songs_in_list_filenames[$prev_idx];

      # Ensure the file is actually defined (should be, but belt-and-suspenders)
          if (defined $prev_song_file) {
            debug (
"Prev Button Check: Using prev_idx = $prev_idx, prev_song_file = $prev_song_file"
            );

            # Manually build the query string...
            my @query_parts;

            # Use fileparse here to get just the filename for the URL
            push @query_parts,
              "chordpro=" . $q->escape (fileparse ($prev_song_file));
            push @query_parts, "setlist=" . $q->escape ($setlist_name_param);
            push @query_parts, "songidx=" . $q->escape ($prev_idx);
            my $prev_url_query_manual = "?" . join ('&', @query_parts);
            my $script_basename       = fileparse ($q->script_name ());

            # Extract title for display
            my ($prev_title) =
              fileparse ($prev_song_file, qr/\.[^.]*$/);
            $prev_title = decode_utf8_safe ($prev_title);
            my $escaped_prev_title = $q->escapeHTML ($prev_title || '');
            my $prev_num_html = $q->span (
              {-class => 'playlist-song-num'},
              ($prev_idx + 1) . '.'
            );

            # Create compact prev link: arrow + number + song title
            $prev_link_html = $q->a ({
                -href  => $script_basename . $prev_url_query_manual,
                -class => 'nav-button prev-link',
                -title => 'Previous: ' . $escaped_prev_title
              },
              $q->span ({-class => 'nav-arrow'}, "&#10094;"),
              ' ',
              $prev_num_html,
              ' ',
              $q->span ({-class => 'nav-song-title'}, $escaped_prev_title)
            );
          } else {
            debug (
"Prev Button Check: File at index $prev_idx was unexpectedly undef."
            );
          }
        } else {
          debug ("Prev Button Check: No valid previous song found.");
        }

        my $next_idx = find_next_valid_index (\@songs_in_list_filenames,
          $current_song_index);
        debug ("Next Button Check: find_next_valid_index returned "
            . ($next_idx // 'undef'));
        if (defined $next_idx) {
          my $next_song_file = $songs_in_list_filenames[$next_idx];

          # Ensure the file is actually defined
          if (defined $next_song_file) {
            debug (
"Next Button Check: Using next_idx = $next_idx, next_song_file = $next_song_file"
            );

            # Manually build the query string...
            my @query_parts;

            # Use fileparse here to get just the filename for the URL
            push @query_parts,
              "chordpro=" . $q->escape (fileparse ($next_song_file));
            push @query_parts, "setlist=" . $q->escape ($setlist_name_param);
            push @query_parts, "songidx=" . $q->escape ($next_idx);
            my $next_url_query_manual = "?" . join ('&', @query_parts);
            my $script_basename       = fileparse ($q->script_name ());

         # --- NEW: Store the full URL for the audio player's data attribute ---
            $next_song_url_for_js = $script_basename . $next_url_query_manual;
            debug ("Next Song URL for JS: " . $next_song_url_for_js);

            # --- END NEW ---

            # Extract title for display
            my ($next_title) =
              fileparse ($next_song_file, qr/\.[^.]*$/);
            $next_title = decode_utf8_safe ($next_title);
            my $escaped_next_title = $q->escapeHTML ($next_title || '');
            my $next_num_html = $q->span (
              {-class => 'playlist-song-num'},
              ($next_idx + 1) . '.'
            );

            # Create compact next link: number + song title + arrow
            $next_link_html = $q->a ({
                -href  => $script_basename . $next_url_query_manual,
                -class => 'nav-button next-link',
                -title => 'Next: ' . $escaped_next_title
              },
              $next_num_html,
              ' ',
              $q->span ({-class => 'nav-song-title'}, $escaped_next_title),
              ' ',
              $q->span ({-class => 'nav-arrow'}, "&#10095;")
            );
          } else {
            debug (
"Next Button Check: File at index $next_idx was unexpectedly undef."
            );
          }
        } else {
          debug ("Next Button Check: No valid next song found.");
        }

        # --- NEW: Generate JavaScript block with setlist data ---
        my $js_setlist_name = escape_javascript ($setlist_name_param);
        my $js_song_idx     = $song_index_param;  # Already validated as integer

        # Create the JS array of song paths
        my @js_song_array_items;
        foreach my $path (@all_song_paths_in_set) {
          if (defined $path) {

            # Escape the path for use inside a JS string literal
            push @js_song_array_items, "'" . escape_javascript ($path) . "'";
          } else {

            # Use 'null' for songs that weren't found
            push @js_song_array_items, 'null';
          }
        } ## end foreach my $path (@all_song_paths_in_set)
        my $js_song_array_string = join (", ", @js_song_array_items);

        $setlist_js_block = qq{
<script>
  const setlistName = '$js_setlist_name';
  const currentSongIndex = $js_song_idx;
  const setlistSongs = [$js_song_array_string];
</script>};
      } else {
        warning ("Could not open setlist file '$setlist_path': $!");
      }
    } else {
      warning ("Setlist file '$setlist_path' not found or not readable.");
    }
  } ## end else [ if ($setlist_name_param...)]
} else {
  debug (
    "Setlist parameters not detected or invalid. Skipping nav generation.");
}

# --- Convert ChordPro content to HTML ---
# This calls the subroutine which handles directives and formatting
my ($meta, $song_html) = chopro2html ($chopro_content, $infile);
$title = $meta->{title};    # Use title extracted by chopro2html

# --- Update music path if necessary (after getting title) ---
updateMusicpath ($chopro_content, $infile) if $title;

# --- Prepare HTML Output ---
# --- Generate allSongs JavaScript Data for Autocomplete (Mobile Search) ---
my $all_songs_js_block = '';
{
  my $songs_ref = get_all_songs ($song_dir);
  my @js_song_objects;
  foreach my $song_file (@$songs_ref) {
    next unless defined $song_file;
    my $title = decode_utf8_safe (scalar fileparse ($song_file, qr/\.[^.]*$/));

    # Escape for JS string
    my $safe_title = $title;
    $safe_title =~ s/\\/\\\\/g;
    $safe_title =~ s/'/\\'/g;

    my $basename  = decode_utf8_safe (basename ($song_file));
    my $safe_file = $basename;
    $safe_file =~ s/\\/\\\\/g;
    $safe_file =~ s/'/\\'/g;

    # We only need title and file for basic autocomplete
    push @js_song_objects, "{'title': '$safe_title', 'file': '$safe_file'}";
  } ## end foreach my $song_file (@$songs_ref)
  my $js_array_content = join (", ", @js_song_objects);
  $all_songs_js_block = qq{
  <script>
    // Injected by webchord.cgi for mobile autocomplete
    var allSongs = [$js_array_content];
  </script>
  };
}

print $q->header (-type => 'text/html', -charset => 'utf-8');
print $q->start_html (
  -title => $title || "Song",
  -dtd   => "-//W3C//DTD HTML 4.01 Transitional//EN",
  -head  => [
    $q->Link ({
        -rel  => 'stylesheet',
        -type => 'text/css',
        -href => '/songbook/songbook.css?v=' . time ()
      }
    ),
    $q->Link ({
        -rel  => 'stylesheet',
        -type => 'text/css',
        -href => '/songbook/question.mark.css'
      }
    ),
    $q->Link ({
        -rel  => 'shortcut icon',
        -type => 'image/x-icon',          # Or image/png if it's a PNG file
        -href => '/songbook/Music.ico'    # Path to your favicon
      }
    ),
    qq{<script src="}
      . $q->escapeHTML ('/songbook/pitch-shifter-worklet.js?v=' . time ())
      . qq{"></script>},
    qq{<script src="}
      . $q->escapeHTML ('/songbook/songbook.js?v=' . time ())
      . qq{"></script>},
    $setlist_js_block,    # Add the setlist JS block here
                          # Add viewport meta tag for mobile responsiveness
    $q->meta (
      {-name => 'viewport', -content => 'width=device-width, initial-scale=1'}
    ),

    # Add mobile search CSS and fix to hide copyright banner on mobile
    qq{
    <style>
      /* Mobile Search Bar Styling */
      #mobile-search-bar {
        display: none;
      }
      \@media (max-width: 768px) {
        /* Hide the middle div which contains the copyright text */
        footer.copyright > div:nth-child(2) {
          display: none !important;
        }
        .footer-line {
          display: none !important;
        }
        
        /* Ensure nav buttons are big enough */
        .footer-nav-btn {
          min-width: 44px !important;
          min-height: 44px !important;
        }

        /* Show Mobile Search Bar */
        #mobile-search-bar-top {
          display: flex;
          flex-direction: column;
          gap: 10px;
          /* Moved to Top of content due to iframe scrolling issues on mobile */
          margin-bottom: 15px; 
          padding: 10px 15px;
          background-color: var(--surface-color); 
          border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        }
        
        #mobile-search-bar-top input {
          width: 100%;
          border-radius: 20px;
          padding: 10px 15px;
          border: 1px solid rgba(255, 255, 255, 0.2);
          background: rgba(255, 255, 255, 0.1);
          color: var(--text-color);
          font-size: 16px; /* Prevent zoom on focus */
          box-sizing: border-box;
        }
        
        #mobile-search-bar-top input:focus {
           background: rgba(255, 255, 255, 0.15);
           outline: none;
           border-color: var(--accent-color);
        }

        /* Adjust autocomplete position for this static header */
        #mobile-search-bar-top .autocomplete-results {
             top: 100%;
             bottom: auto;
             border-radius: 0 0 8px 8px;
             border-top: none; 
             border-bottom: 1px solid var(--border-color);
             max-height: 200px;
             overflow-y: auto;
             z-index: 10000;
        }

        /* Ensure content clears the fixed bottom tabs (approx 120px) */
        body {
            /* 
              We need enough padding so the last line of lyrics isn't hidden 
              behind the parent site's bottom tabs (bottom: 60px, height: 60px).
              Plus a little extra for breathing room.
            */
            padding-bottom: 120px !important; 
        }

        /* --- Hide Elements on Mobile (User Request) --- */
        
        /* 1. Hide "Blue Notes" Icon / Header Image */
        #heading img {
            display: none !important;
        }

        /* 2. Hide Artists and Sets Dropdowns */
        /* Note: We target the specific selects by name or context if possible, 
           or use general selector if they are the only ones in that row.
           Based on code, they are in a table row. Let's try to hide the row or cell?
           Actually, just hiding the selects is safer. */
        select[name="set"],
        select[name="chordpro"] {
             display: none !important;
        }
        
        /* User also mentioned "remove the blue notes at the top". 
           If that means the whole header table might be too big? 
           For now, hiding the image is the direct request. */

        /* 3. Increase Media Player Size */
        audio {
            width: 100% !important;
            height: 40px; /* Make it a bit taller for touch */
        }
      }


    </style>
    },

    qq{<script src="}
      . $q->escapeHTML ('/songbook/question.mark.js?v=' . time ())
      . qq{"></script>},
    $all_songs_js_block
  ]
);


my $home_link = $q->a (
  {-href => '/songbook'},
  $q->img ({
      -src    => '/songbook/Music.ico',
      -alt    => 'Home',
      -border => 0,
      -style  => 'width: 100%; height: auto;',
    }
  )
);
(my $profile = $infile) =~ s/^\Q$base_dir\E\/?//;
my $title_link = $q->a (
  {-href => "viewpro.php?file=$profile"},
  $q->escapeHTML ($title || 'Unknown Title')
);
my $artist_link = $q->a ({
    -href => "/songbook/displayartist.php?artist="
      . $q->escape ($meta->{artist}),
    -class => 'accent-text',
  },
  $q->escapeHTML ($meta->{artist})
);
my $audio_source        = '';
my $music_file_web_path = '';
my $download_menu_item  = '';
my $speed_menu_item     = '';

sub _file_md5 {
  my ($path) = @_;
  return '' unless -r $path;
  require Digest::MD5;
  open my $fh, '<:raw', $path or return '';
  my $ctx = Digest::MD5->new;
  $ctx->addfile($fh);
  close $fh;
  return $ctx->hexdigest;
}

sub _fetch_upstream_audio {
  my ($query_path) = @_;
  return (undef, undef) unless defined $query_path && $query_path ne '';
  eval {
    require HTTP::Tiny;
    require JSON::PP;
    require File::Path;
  };
  return (undef, undef) if $@;

  my $http = HTTP::Tiny->new(timeout => 4);
  my $meta_url = $upstream_sync_url . '?action=audio_meta&path=' . $q->escape($query_path);
  my $res = $http->get($meta_url);
  return (undef, undef) unless $res->{success};

  my $meta = eval { JSON::PP::decode_json($res->{content}) };
  return (undef, undef) unless ref($meta) eq 'HASH' && $meta->{ok} && $meta->{rel_path};

  my $rel = $meta->{rel_path};
  return (undef, undef) if $rel =~ m{(?:^|/)\.\.(?:/|$)};
  my $mime = ($rel =~ /\.flac$/i) ? 'audio/flac' : 'audio/mpeg';
  my $dest = File::Spec->catfile($music_base_dir, split m{/}, $rel);
  my $remote_md5 = $meta->{md5} // '';

  if (-r $dest && ($remote_md5 eq '' || _file_md5($dest) eq $remote_md5)) {
    return ($rel, $mime);
  }

  my $dest_dir = File::Basename::dirname($dest);
  File::Path::make_path($dest_dir) unless -d $dest_dir;
  my $tmp = "$dest.tmp.$$";
  my $dl_http = HTTP::Tiny->new(timeout => 60);
  my $dl_url = $upstream_sync_url . '?action=audio_get&path=' . $q->escape($rel);
  my $dl_res = $dl_http->mirror($dl_url, $tmp);
  if ($dl_res->{success} && -s $tmp && ($remote_md5 eq '' || _file_md5($tmp) eq $remote_md5)) {
    rename($tmp, $dest);
    return ($rel, $mime) if -r $dest;
  }
  unlink $tmp if -e $tmp;
  return -r $dest ? ($rel, $mime) : (undef, undef);
}

sub resolveMusicFile {
  my ($music_path, $title) = @_;
  my @candidates;
  my $query_key;

  if (defined $music_path && $music_path ne '') {
    my $rel = $music_path;
    $rel =~ s{\\}{/}g;
    $rel =~ s{^/?Music/}{}i;
    $rel =~ s{^\s+|\s+$}{}g;
    if ($rel ne '' && $rel !~ /(?:^|\/)\.\.(?:\/|$)/) {
      $query_key = $rel;
      if ($rel =~ /\.(mp3|flac)$/i) {
        push @candidates, [$rel, lc($1) eq 'flac' ? 'audio/flac' : 'audio/mpeg'];
      } else {
        push @candidates, ["$rel.mp3", 'audio/mpeg'], ["$rel.flac", 'audio/flac'];
      }
    }
  }

  if (defined $title && $title ne '') {
    $query_key //= $title;
    push @candidates, ["$title.mp3", 'audio/mpeg'], ["$title.flac", 'audio/flac'];
  }

  # If /opt/songbook/Music is a cache directory (not a symlink to /Music), validate/fetch from upstream
  if (!-l $music_base_dir && defined $query_key) {
    my ($u_rel, $u_mime) = _fetch_upstream_audio($query_key);
    return ($u_rel, $u_mime) if defined $u_rel;
  }

  for my $cand (@candidates) {
    my ($rel, $mime) = @$cand;
    my $full = File::Spec->catfile($music_base_dir, split m{/}, $rel);
    return ($rel, $mime) if -r $full;
  }
  return (undef, undef);
}

# Check for music file using {musicpath:...} first, falling back to title
my ($resolved_rel, $resolved_mime) = resolveMusicFile($meta->{musicpath}, $title);
if (defined $resolved_rel) {
  my $encoded_rel = join('/', map { $q->escape($_) } split m{/}, $resolved_rel);
  $music_file_web_path = "$music_web_path/$encoded_rel";
  $audio_source = qq{<source src="$music_file_web_path" type="$resolved_mime">};
}
my $audio_player = '';
if ($audio_source) {
  my $style_attr = 'padding:0; margin:0; width: 95%; vertical-align: middle;';

  $download_menu_item =
    qq{<a id="download-link" href="$music_file_web_path" download="" class="audio-options-item audio-options-action" role="menuitem" title="Download Audio">}
    . qq{<span class="audio-options-icon">&#11015;</span><span>Download Audio</span>}
    . qq{</a>};

  $speed_menu_item =
    qq{<div class="audio-options-item audio-options-speed">}
    . qq{<label for="playback-speed">Playback Speed</label>}
    . qq{<select id="playback-speed" class="speed-select" title="Playback Speed">}
    . qq{<option value="1">1.0x</option>}
    . qq{<option value="0.9">0.9x</option>}
    . qq{<option value="0.8">0.8x</option>}
    . qq{<option value="0.7">0.7x</option>}
    . qq{<option value="0.6">0.6x</option>}
    . qq{<option value="0.5">0.5x</option>}
    . qq{</select>}
    . qq{</div>};

  $audio_player =
qq{<audio id="song_audio_player" controls controlslist="nodownload noplaybackrate" style="$style_attr" data-next-song-url="$next_song_url_for_js">\n}
    . $audio_source
    . qq{\nYour browser does not support HTML5 Audio.\n</audio>};
} ## end if ($audio_source)

my $options_dropdown_html = qq{
<div class="audio-options-dropdown">
  <button type="button" id="audio-options-btn" class="audio-options-btn" aria-expanded="false" aria-haspopup="true" title="Player &amp; Page Options">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/>
      <line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/>
      <line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/>
      <line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/>
      <line x1="17" y1="16" x2="23" y2="16"/>
    </svg>
    <span>Options</span>
    <span class="audio-options-caret" aria-hidden="true">&#9662;</span>
  </button>
  <div id="audio-options-menu" class="audio-options-menu" role="menu" hidden>
    <label class="audio-options-item audio-options-toggle" for="autoplay_toggle">
      <input type="checkbox" id="autoplay_toggle" name="autoplay_toggle">
      <span>Autoplay</span>
    </label>
    $speed_menu_item
    <div class="audio-options-divider"></div>
    $download_menu_item
    <button type="button" class="audio-options-item audio-options-action" role="menuitem" onclick="copyCurrentUrlToClipboard(); if (window.closeAudioOptionsMenu) window.closeAudioOptionsMenu();" title="Copy Link to Clipboard">
      <span class="audio-options-icon">&#128279;</span><span>Copy Link</span>
    </button>
    <button type="button" class="audio-options-item audio-options-action" role="menuitem" onclick="document.getElementById('helpUnderlay').classList.add('help-isVisible'); if (window.closeAudioOptionsMenu) window.closeAudioOptionsMenu();" title="Keyboard Shortcuts">
      <span class="audio-options-icon">&#63;</span><span>Keyboard Shortcuts</span>
    </button>
    <a href="/songs/help.html" target="_top" class="audio-options-item audio-options-action" role="menuitem" title="Help / User Guide">
      <span class="audio-options-icon">&#128735;</span><span>Help / User Guide</span>
    </a>
  </div>
</div>
};

# --- Build the content for the last cell (Audio/Marks) ---
my $last_cell_content = $audio_player;
if ($audio_player) {
  $last_cell_content .= $q->br
    . $q->p ({
      -align => 'center',
      -style => 'margin-top: 5px; color: var(--text-color); margin-bottom: 0;'
    },
    $q->a (
      {-id => 'btn-mark-a', -class => 'mark-link', -href => '#', -title => 'Set Mark A (A)'},
      $q->span ({-class => 'mark-label'}, "Mark A:")
    ),
    ' ',
    $q->span (
      {-id => 'a', -class => 'mark-value'},
      $q->span ({-class => 'not-set'}, "not set")
    ),
    '&nbsp;&nbsp;',
    $q->a (
      {-id => 'btn-mark-b', -class => 'mark-link', -href => '#', -title => 'Set Mark B (B)'},
      $q->span ({-class => 'mark-label'}, "Mark B:")
    ),
    ' ',
    $q->span (
      {-id => 'b', -class => 'mark-value'},
      $q->span ({-class => 'not-set'}, "not set")
    ),
    '&nbsp;&nbsp;',
    '<button type="button" id="clear-loop" class="clear-btn" title="Clear A-B Loop (C)" aria-label="Clear A-B Loop"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>'
    );
} ## end if ($audio_player)

# --- Print the Heading Table ---
my $setlist_link_html         = '';
my $setlist_link_html_wrapped = '';

if (defined $setlist_name_param && $setlist_name_param ne '') {

  # Create link back to displayplaylist.php
  my $setlist_display_url =
    "/songbook/displayplaylist.php?playlist=" . $q->escape ($setlist_name_param);

  (my $setlist_display_name = $setlist_name_param) =~ s/\.lst$//i;
  my $escaped_setlist_name = $q->escapeHTML ($setlist_display_name);

  my $setlist_label_link = $q->a (
    {-href => $setlist_display_url, -title => "View $escaped_setlist_name"},
    'Playlist:'
  );

  my $sets_ref = get_all_sets ($list_dir);
  my @set_options;
  foreach my $set_item (@$sets_ref) {
    my $set_fname = fileparse ($set_item);
    (my $set_t = $set_fname) =~ s/\.lst$//i;
    my $selected = (lc ($set_fname) eq lc ($setlist_name_param)) ? ' selected' : '';
    push @set_options,
        '<option value="'
      . $q->escapeHTML ($set_fname) . '"'
      . $selected . '>'
      . $q->escapeHTML ($set_t)
      . '</option>';
  } ## end foreach my $set_item (@$sets_ref)

  my $setlist_select_html =
      '<select class="set-heading-select" onchange="if(this.value) window.location.href=\'/songbook/displayplaylist.php?playlist=\' + encodeURIComponent(this.value);">'
    . join ('', @set_options)
    . '</select>';

  my $setlist_back_btn = $q->a (
    {
      -href  => $setlist_display_url,
      -class => 'audio-options-btn',
      -style => 'text-decoration: none;',
      -title => "Back to $escaped_setlist_name"
    },
    '&#8617;'
  );

  # --- Wrap the label, dropdown, and back link in a div with id="title" ---
  $setlist_link_html_wrapped = $q->div (
    {-id => 'title', -style => 'display: flex; align-items: center; gap: 8px;'},
    $setlist_label_link,
    $setlist_select_html,
    $setlist_back_btn
  );
} ## end if (defined $setlist_name_param...)

# --- Insert Mobile Search Bar Here (Top of Content) ---
# --- Insert Mobile Search Bar Here (Top of Content) ---
print qq{
<div id="mobile-search-bar-top">
    <div style="position: relative;">
        <input type="text" id="footer-song-search" placeholder="Search Song..." data-bwignore="true" autocomplete="off">
        <div class="autocomplete-results"></div>
    </div>
    <form action="/songbook/search.php" method="get" style="margin: 0;">
        <input type="text" name="q" placeholder="Search Title / Lyrics" data-bwignore="true" autocomplete="off">
        <input type="hidden" name="type" value="lyrics">
    </form>
</div>
<script>
document.addEventListener('DOMContentLoaded', function() {
    var input = document.getElementById('footer-song-search');
    var container = input.parentNode.querySelector('.autocomplete-results');
    if (input && container && typeof initAutocomplete === 'function') {
        initAutocomplete(input, container);
    }
    
    // --- Tap to Play/Pause Logic ---
    const audio = document.getElementById('song_audio_player');
    if (audio) {
        document.body.addEventListener('click', function(e) {
            // Check if the click target is interactive (link, input, button, audio itself)
            const target = e.target;
            const tagName = target.tagName.toLowerCase();
            
            // Do NOT toggle if clicking these:
            if (tagName === 'a' || 
                tagName === 'input' || 
                tagName === 'button' || 
                tagName === 'select' || 
                tagName === 'option' ||
                tagName === 'textarea' ||
                tagName === 'audio' ||
                target.closest('#key-select') ||
                target.closest('.mark-value') ||
                target.closest('.mark-label') ||
                target.closest('.mark-link') ||
                target.closest('.clear-btn') ||
                target.closest('.audio-options-dropdown') ||
                (document.getElementById('audio-options-menu') && !document.getElementById('audio-options-menu').hidden) ||
                target.closest('.autocomplete-results') ||
                target.closest('#mobile-search-bar-top') ||
                target.closest('footer') || /* Footer buttons */
                target.closest('.sidebar-wrapper') /* Parent tabs if reachable */
               ) {
                return;
            }
            
            // Prevent default? Maybe not, just toggle.
            // Toggle Play/Pause
            if (audio.paused) {
                audio.muted = false;
                audio.play();
                showToast("Playing");
            } else {
                audio.pause();
                showToast("Paused");
            }
        });

        audio.addEventListener('play', function() {
            this.muted = false;
        });
    }
});
</script>
};

my $key_select_html = '';
{
  my $base_key    = $meta->{key}      // '';
  my $audio_key   = $meta->{audiokey} // '';
  my $parsed_base = parse_key ($base_key);
  my @options_html;

  if ($parsed_base) {
    my $key_names_ref =
      $parsed_base->{is_minor} ? \@MINOR_KEY_NAMES : \@MAJOR_KEY_NAMES;
    for my $pc (0 .. 11) {
      my $delta = ($pc - $parsed_base->{pitch_class} + 12) % 12;
      my $key_label =
        ($delta == 0 && $base_key ne '') ? $base_key : $key_names_ref->[$pc];
      my $hint =
          ($delta == 0) ? ''
        : ($delta <= 6) ? " (+$delta)"
        :                 " (" . ($delta - 12) . ")";
      my $selected = ($delta == 0) ? ' selected="selected"' : '';
      my $esc_key  = $q->escapeHTML ($key_label);
      my $esc_disp = $q->escapeHTML ($key_label . $hint);
      push @options_html,
        qq{<option value="$delta" data-key-name="$esc_key"$selected>$esc_disp</option>};
    }
  } else {
    my $fallback_label = $base_key ne '' ? $base_key : 'Unknown';
    my $esc_fb         = $q->escapeHTML ($fallback_label);
    push @options_html,
      qq{<option value="0" data-key-name="$esc_fb" selected="selected">$esc_fb</option>};
    for my $signed (1 .. 6, -5 .. -1) {
      my $delta    = ($signed + 12) % 12;
      my $sign_str = $signed > 0 ? "+$signed" : "$signed";
      push @options_html,
        qq{<option value="$delta" data-key-name="$sign_str st">$sign_str st</option>};
    }
  }

  my $esc_base_key  = $q->escapeHTML ($base_key);
  my $esc_audio_key = $q->escapeHTML ($audio_key);
  $key_select_html =
    qq{<select id="key-select" class="key-select" title="Change Key" aria-label="Song Key" data-base-key="$esc_base_key" data-audio-key="$esc_audio_key">}
    . join ('', @options_html)
    . qq{</select>};
}

print $q->table (
  {-id => 'heading'},

  $q->Tr (

    # Cell 1: Home Icon and Version
    $q->td ({
        -align  => 'center',
        -width  => '10%',      # Adjusted width
        -valign => 'middle',
      },
      $q->a ({
          -href   => '/songs',
          -target => '_top',
          -style  => 'text-decoration: none;'
        },
        $q->span ({
            -class => 'home-icon',
            -style => 'font-size: 40px; line-height: 1; color: #4285F4;',
          },
          '&#9835;'
        )
      ),
      $q->div ({
          -class => 'version-text',
        },
        do {
          my $vfile = File::Basename::dirname ($0) . '/VERSION';
          my $ver   = '';
          if (open my $vfh, '<:encoding(UTF-8)', $vfile) {
            $ver = <$vfh>;
            close $vfh;
            $ver = trim ($ver) if defined $ver;
          }
          $q->escapeHTML ($ver // '');
        }
      )
    ),

    # Cell 2: Title and Links (Merged center)
    $q->td ({
        -align => 'center',
        -width => '55%',
      },
      $q->h1 (
        $q->a ({
            -href   => '/songs',
            -target => '_top',
            -style  => 'text-decoration: none; color: inherit;'
          },
          "Songbook"
        )
      ),

      # Set line moved to right column

      # Song title with navigation buttons (if in setlist context)
      $q->div ({
          -style =>
'display: flex; align-items: center; justify-content: center; gap: 15px; margin: 10px 0;'
        },
        ($prev_link_html ? $prev_link_html : ''),
        $q->h2 (
          {-style => 'margin: 0;'},
          ($current_playlist_num ne ''
            ? $q->span (
                {-class => 'playlist-song-num current-song-num'},
                $current_playlist_num
              )
              . ' '
            : '')
            . $title_link
        ),
        ($next_link_html ? $next_link_html : '')
      ),

      # Artist / Key / Capo Info - Centered
      $q->div ({
          -style => 'text-align: center; margin-bottom: 5px; font-weight: bold;'
        },
        $q->span ({-style => 'color: var(--header-text);'}, "Artist: "),
        $q->a ({
            -href => "/songbook/displayartist.php?artist="
              . $q->escape ($meta->{artist})
          },
          $q->span (
            {-class => 'accent-text'},
            $q->escapeHTML ($meta->{artist} || 'Unknown')
          )
        ),
        $q->span ({-style => 'color: var(--header-text);'}, " | Key: "),
        $key_select_html,

        # Notes Section - Only show if there are notes (including Capo)
        do {
          my @display_notes;
          if (defined $meta->{capo} && $meta->{capo} ne '' && $meta->{capo} ne '0') {
            push @display_notes, 'Capo:' . $meta->{capo};
          }
          if ($meta->{notes} && @{$meta->{notes}}) {
            push @display_notes, @{$meta->{notes}};
          }
          @display_notes
          ? (
            $q->span ({-style => 'color: var(--header-text);'}, " | Notes: "),
            $q->span ({-class => 'accent-text'}, $q->escapeHTML (join (', ', @display_notes)))
            )
          : ()
        }
      )
    ),

    # Cell 3: Audio Player / Marks
    $q->td (
      {-align => 'center', -width => '35%', -valign => 'middle'},

      # Set line and options dropdown (centered above audio player)
      $q->div ({
          -style => 'font-size: 1.1em; margin: 0 0 8px 0; text-align: center; display: flex; align-items: center; justify-content: center; gap: 15px;'
        },
        ($setlist_link_html_wrapped ? $setlist_link_html_wrapped : ''),
        $options_dropdown_html
      ),
      $last_cell_content
    )
  )
);

# --- Generate Navigation Tabs (Dropdowns) ---
# Only generate if we want to show them (User request: "come in to the website such that there are tabs")
my $nav_tabs_html = '';
{
  my $artists_ref = get_all_artists ($song_dir);
  my $sets_ref    = get_all_sets ($song_dir);
  my $songs_ref   = get_all_songs ($song_dir);

  # Start Table
  $nav_tabs_html .= $q->table ({
      -style =>
'margin: 10px auto; border-collapse: separate; border-spacing: 5px; background: transparent; padding: 10px; border-radius: 8px; border: none;'
    },    # Removed border/bg per request

    # --- Artists Row ---
    $q->Tr (

      # Removed Labels per request
      $q->td (
        $q->start_form (
          -method => 'GET',
          -action => 'displayartist.php',
          -style  => 'margin:0;'
        ),
'<select name="artist" class="uniform-input-width" onchange="this.form.submit()" style="margin:0;">',
        '<option value="">Artists...</option>',    # Placeholder
        (
          map {
                '<option value="'
              . $q->escapeHTML ($_) . '">'
              . $q->escapeHTML ($_)
              . '</option>'
          } @$artists_ref
        ),
        '</select>',
        $q->end_form ()
      ),

      # --- Sets Row ---
      $q->td (
        $q->start_form (
          -method => 'GET',
          -action => 'displayset.php',
          -style  => 'margin:0;'
        ),
'<select name="set" class="uniform-input-width" onchange="this.form.submit()" style="margin:0;">',
        '<option value="">Sets...</option>',    # Placeholder
        (
          map {
            my $val  = $_;
            my $disp = $val;
            $disp =~ s/\.lst$//;
            '<option value="'
              . $q->escapeHTML ($val) . '">'
              . $q->escapeHTML ($disp)
              . '</option>'
          } @$sets_ref
        ),
        '</select>',
        $q->end_form ()
      ),

      # --- Songs Row ---
      $q->td (
        $q->start_form (
          -method => 'GET',
          -action => 'webchord.cgi',
          -style  => 'margin:0;'
        ),
'<select name="chordpro" class="uniform-input-width" onchange="this.form.submit()" style="margin:0;">',
        '<option value="">Songs...</option>',    # Placeholder
        (
          map {
            my $val  = $_;
            my $disp = $val;
            $disp =~ s/\.pro$//;
            '<option value="'
              . $q->escapeHTML ($val) . '">'
              . $q->escapeHTML ($disp)
              . '</option>'
          } @$songs_ref
        ),
        '</select>',
        $q->end_form ()
      )
    )    # End Tr
  );
}

# Print the Navigation Tabs
print $nav_tabs_html;

# --- Print Song Content ---
# --- Footer Generation ---
my $email    = 'Andrew@DeFaria.com';
my $year_str = 1900 + (localtime)[5];
my $mod_time =
  POSIX::strftime ("%B %d %Y @ %I:%M %p", localtime ((stat ($infile))[9]));

# Determine Prev/Next buttons
# If we have setlist navigation links ($prev_link_html, $next_link_html), use them.
# Otherwise, use history.back() / history.forward() buttons.

my $left_button = $prev_link_html;
if (!$left_button) {
  $left_button = qq{
    <button class="footer-nav-btn left" onclick="history.back()" aria-label="Previous Page" title="Go Back">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="15 18 9 12 15 6"></polyline>
      </svg>
    </button>
  };
} ## end if (!$left_button)

my $right_button = $next_link_html;
if (!$right_button) {
  $right_button = qq{
    <button class="footer-nav-btn right" onclick="history.forward()" aria-label="Next Page" title="Go Forward">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="9 18 15 12 9 6"></polyline>
      </svg>
    </button>
  };
} ## end if (!$right_button)

print $q->div ({-id => 'song'},
  $q->div ({-id => 'lyrics-scroller'}, $song_html));

print qq{
<footer class="copyright" style="display: flex; align-items: center; justify-content: space-between; padding: 10px 20px;">
  <div style="display: flex; align-items: center; gap: 15px; flex-shrink: 0;">
    $left_button
  </div>

  <div style="flex-grow: 1; text-align: center;">
    <div class="footer-line"><span id="footer-mod-date">This page was last modified: $mod_time</span></div>
    <div class="footer-line">Copyright &copy; $year_str - All rights reserved <a href="mailto:$email">$email</a></div>
    <div class="footer-line">Website by Andrew DeFaria with the help of his AI friend - Gemini</div>
  </div>

  $right_button
</footer>
};

print $q->end_html;

exit 0;
