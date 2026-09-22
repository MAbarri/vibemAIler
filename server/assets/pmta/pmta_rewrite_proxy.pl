#!/usr/bin/perl
# Sits between PMTA and a local stunnel instance (one listener per distinct
# relay target), stripping the ESMTP "AUTH=" MAIL FROM parameter that PMTA
# v4.0r8 (2012) unconditionally appends to any authenticated relay
# connection — regardless of whether the remote server actually advertised
# support for it. Some providers (Seznam, confirmed) hard-reject the whole
# MAIL FROM command over this ("555 5.5.4 server does not know how to
# handle such argument: AUTH"), which then desyncs PMTA's pipelined
# RCPT/DATA and silently kills the delivery. Others (Gmail, confirmed) just
# accept it. Stripping it unconditionally is safe either way — the value
# PMTA sends is always the anonymized "<>" (no actual submitter identity
# disclosed), so nothing meaningful is lost by removing it.
#
# Usage: pmta_rewrite_proxy.pl <config-file>
# Config format: one "<listen_port> <connect_port>" pair per line — this
# proxy listens on 127.0.0.1:<listen_port> (what PMTA's vmta "route"
# points at) and forwards to 127.0.0.1:<connect_port> (the local stunnel
# instance that does the real TLS to the actual upstream host).
use strict;
use warnings;
use IO::Socket::INET;
use IO::Select;
use POSIX ':sys_wait_h';

my $config_file = shift @ARGV or die "usage: $0 <config-file>\n";

$SIG{CHLD} = sub { 1 while waitpid(-1, WNOHANG) > 0 };

my @targets;
open(my $fh, '<', $config_file) or die "cannot open $config_file: $!";
while (<$fh>) {
  chomp;
  next unless /^(\d+)\s+(\d+)$/;
  push @targets, [$1, $2];
}
close $fh;
die "no targets configured in $config_file\n" unless @targets;

# Strip a `AUTH=...` parameter from a MAIL FROM command line, leaving
# everything else (BODY=, SIZE=, other params) untouched.
sub strip_auth_param {
  my ($line) = @_;
  return $line unless $line =~ /^MAIL FROM:/i;
  $line =~ s/\s+AUTH=\S+//i;
  return $line;
}

sub handle_connection {
  my ($client, $connect_port) = @_;
  my $upstream = IO::Socket::INET->new(
    PeerAddr => '127.0.0.1',
    PeerPort => $connect_port,
    Proto    => 'tcp',
  );
  unless ($upstream) {
    close $client;
    return;
  }
  $client->autoflush(1);
  $upstream->autoflush(1);

  my $pid = fork();
  if (!defined $pid) {
    close $client;
    close $upstream;
    return;
  }
  if ($pid == 0) {
    # Child: relay upstream -> client verbatim (nothing to rewrite in
    # server responses).
    my $buf;
    while (my $n = sysread($upstream, $buf, 65536)) {
      last unless syswrite($client, $buf, $n);
    }
    close $client;
    close $upstream;
    exit 0;
  }

  # Parent: relay client (PMTA) -> upstream, rewriting complete MAIL FROM
  # command lines as they're seen; byte-transparent (including the message
  # body once DATA has been sent) otherwise. Commands may arrive pipelined
  # (multiple in one read()) or split across multiple read()s — buffer
  # until full lines are available; once a `DATA` command line has been
  # forwarded, switch to raw passthrough (tracking only a small rolling
  # tail to detect the "\r\n.\r\n" end-of-data marker) so large message
  # bodies are never fully buffered in memory.
  my $line_buf = '';
  my $in_data = 0;
  my $buf;
  while (my $n = sysread($client, $buf, 65536)) {
    if ($in_data) {
      syswrite($upstream, $buf, $n);
      $line_buf = substr($line_buf . $buf, -5);
      if ($line_buf =~ /\r\n\.\r\n\z/) { $in_data = 0; $line_buf = ''; }
      next;
    }
    $line_buf .= $buf;
    my $out = '';
    while ($line_buf =~ s/\A(.*?\r\n)//) {
      my $line = $1;
      (my $content = $line) =~ s/\r\n\z//;
      $out .= strip_auth_param($content) . "\r\n";
      if ($content =~ /^DATA\b/i) {
        $in_data = 1;
        last;
      }
    }
    syswrite($upstream, $out, length($out)) if length($out);
    if ($in_data && length($line_buf)) {
      syswrite($upstream, $line_buf, length($line_buf));
      $line_buf = '';
    }
  }
  close $client;
  close $upstream;
  exit 0;
}

my @listeners;
for my $t (@targets) {
  my ($listen_port, $connect_port) = @$t;
  my $sock = IO::Socket::INET->new(
    LocalAddr => '127.0.0.1',
    LocalPort => $listen_port,
    Proto     => 'tcp',
    Listen    => 128,
    ReuseAddr => 1,
  ) or die "cannot listen on 127.0.0.1:$listen_port: $!";
  push @listeners, [$sock, $connect_port];
}

my $sel = IO::Select->new(map { $_->[0] } @listeners);
while (1) {
  my @ready = $sel->can_read;
  for my $sock (@ready) {
    my ($entry) = grep { $_->[0] == $sock } @listeners;
    next unless $entry;
    my $connect_port = $entry->[1];
    my $client = $sock->accept or next;
    my $pid = fork();
    if ($pid == 0) {
      $_->[0]->close for @listeners;
      handle_connection($client, $connect_port);
      exit 0;
    }
    close $client;
  }
}
