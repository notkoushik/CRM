import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:path_provider/path_provider.dart';
import 'package:record/record.dart';
import 'package:speech_to_text/speech_to_text.dart';
import '../models/pre_lead.dart';

class VoiceAudioAttachment {
  const VoiceAudioAttachment({
    required this.base64,
    required this.mime,
    required this.durationSec,
    required this.filePath,
  });

  final String base64;
  final String mime;
  final int durationSec;
  final String filePath;
}

class VoiceNoteComposer extends StatefulWidget {
  const VoiceNoteComposer({
    super.key,
    required this.controller,
    required this.onVoiceUsed,
    this.onAudioChanged,
    this.hintText = 'Tap Speak to convert voice to words, or type…',
    this.maxLines = 3,
    this.compactChatBar = false,
    this.onSend,
    this.busy = false,
    this.quickReplies = const [],
  });

  final TextEditingController controller;
  final VoidCallback onVoiceUsed;
  final ValueChanged<VoiceAudioAttachment?>? onAudioChanged;
  final String hintText;
  final int maxLines;
  final bool compactChatBar;
  final VoidCallback? onSend;
  final bool busy;
  final List<(String, String)> quickReplies;

  @override
  State<VoiceNoteComposer> createState() => _VoiceNoteComposerState();
}

class _VoiceNoteComposerState extends State<VoiceNoteComposer> {
  final SpeechToText _speech = SpeechToText();
  final AudioRecorder _recorder = AudioRecorder();
  final AudioPlayer _player = AudioPlayer();

  bool _listening = false;
  bool _recording = false;
  bool _playing = false;
  int _recordSec = 0;
  Timer? _recordTimer;
  VoiceAudioAttachment? _attachment;
  String _interim = '';
  String? _error;

  @override
  void initState() {
    super.initState();
    _player.onPlayerComplete.listen((_) {
      if (mounted) setState(() => _playing = false);
    });
  }

  @override
  void dispose() {
    _recordTimer?.cancel();
    if (_listening) {
      _speech.stop();
    }
    if (_recording) {
      _recorder.stop();
    }
    _recorder.dispose();
    _player.dispose();
    super.dispose();
  }

  String _formatDuration(int sec) {
    final m = (sec ~/ 60).toString();
    final s = (sec % 60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  Future<void> _toggleListen() async {
    if (_recording) return;
    if (_listening) {
      await _speech.stop();
      setState(() {
        _listening = false;
        _interim = '';
      });
      return;
    }

    setState(() => _error = null);
    final available = await _speech.initialize(
      onError: (err) {
        if (!mounted) return;
        setState(() {
          _listening = false;
          _error = err.errorMsg;
        });
      },
      onStatus: (status) {
        if (!mounted) return;
        if (status == 'done' || status == 'notListening') {
          setState(() {
            _listening = false;
            _interim = '';
          });
        }
      },
    );

    if (!available) {
      setState(() {
        _error = 'Microphone speech recognition is not available on this device.';
      });
      return;
    }

    setState(() => _listening = true);
    await _speech.listen(
      listenOptions: SpeechListenOptions(
        listenMode: ListenMode.dictation,
        partialResults: true,
      ),
      onResult: (result) {
        if (!mounted) return;
        if (result.finalResult) {
          final updated = cleanSpokenTranscript(
            widget.controller.text,
            result.recognizedWords,
          );
          widget.controller.text = updated;
          widget.controller.selection = TextSelection.collapsed(
            offset: updated.length,
          );
          widget.onVoiceUsed();
          setState(() => _interim = '');
        } else {
          setState(() => _interim = result.recognizedWords);
        }
      },
    );
  }

  Future<void> _toggleRecord() async {
    if (_listening) {
      await _speech.stop();
      setState(() {
        _listening = false;
        _interim = '';
      });
    }

    if (_recording) {
      _recordTimer?.cancel();
      final path = await _recorder.stop();
      final duration = _recordSec < 1 ? 1 : _recordSec;
      setState(() => _recording = false);

      if (path == null || path.isEmpty) return;
      final file = File(path);
      if (!await file.exists()) return;

      final bytes = await file.readAsBytes();
      final attachment = VoiceAudioAttachment(
        base64: base64Encode(bytes),
        mime: 'audio/mp4',
        durationSec: duration,
        filePath: path,
      );
      if (!mounted) return;
      setState(() => _attachment = attachment);
      widget.onAudioChanged?.call(attachment);
      return;
    }

    setState(() => _error = null);
    final hasPerm = await _recorder.hasPermission();
    if (!hasPerm) {
      setState(() {
        _error = 'Microphone permission denied. Please allow microphone access.';
      });
      return;
    }

    if (_playing) {
      await _player.stop();
      setState(() => _playing = false);
    }

    final dir = await getTemporaryDirectory();
    final outPath =
        '${dir.path}/voice_note_${DateTime.now().millisecondsSinceEpoch}.m4a';

    await _recorder.start(
      const RecordConfig(
        encoder: AudioEncoder.aacLc,
        bitRate: 64000,
        sampleRate: 16000,
      ),
      path: outPath,
    );

    _recordTimer?.cancel();
    setState(() {
      _recording = true;
      _recordSec = 0;
    });
    _recordTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() => _recordSec++);
    });
  }

  Future<void> _togglePlayPreview() async {
    final att = _attachment;
    if (att == null) return;
    if (_playing) {
      await _player.pause();
      setState(() => _playing = false);
    } else {
      await _player.play(DeviceFileSource(att.filePath));
      setState(() => _playing = true);
    }
  }

  Future<void> _clearAttachment() async {
    if (_playing) {
      await _player.stop();
    }
    setState(() {
      _playing = false;
      _attachment = null;
    });
    widget.onAudioChanged?.call(null);
  }

  @override
  Widget build(BuildContext context) {
    if (widget.compactChatBar) {
      return Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_listening && _interim.isNotEmpty)
            Container(
              margin: const EdgeInsets.only(bottom: 6),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
              decoration: BoxDecoration(
                color: const Color(0xFFF0FDFA),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: const Color(0xFF99F6E4)),
              ),
              child: Text(
                'Hearing: $_interim',
                style: const TextStyle(
                  fontSize: 12,
                  fontStyle: FontStyle.italic,
                  color: Color(0xFF134E4A),
                ),
              ),
            ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Text(
                _error!,
                style: const TextStyle(fontSize: 11, color: Color(0xFFBE123C)),
              ),
            ),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              IconButton(
                tooltip: _listening ? 'Stop speaking' : 'Speak (Voice → Words)',
                onPressed: widget.busy ? null : _toggleListen,
                style: IconButton.styleFrom(
                  backgroundColor: _listening
                      ? const Color(0xFFE11D48)
                      : const Color(0xFFCCFBF1),
                  foregroundColor: _listening
                      ? Colors.white
                      : const Color(0xFF115E59),
                ),
                icon: Icon(
                  _listening ? Icons.stop_rounded : Icons.mic_rounded,
                  size: 20,
                ),
              ),
              if (widget.quickReplies.isNotEmpty)
                PopupMenuButton<String>(
                  tooltip: '1-tap quick note',
                  icon: const Icon(
                    Icons.bolt_rounded,
                    color: Color(0xFF64748B),
                    size: 20,
                  ),
                  onSelected: (text) {
                    widget.controller.text = text;
                    widget.controller.selection = TextSelection.collapsed(
                      offset: text.length,
                    );
                  },
                  itemBuilder: (ctx) => widget.quickReplies
                      .map(
                        (q) => PopupMenuItem<String>(
                          value: q.$2,
                          child: Text(q.$1, style: const TextStyle(fontSize: 13)),
                        ),
                      )
                      .toList(),
                ),
              Expanded(
                child: TextField(
                  controller: widget.controller,
                  minLines: 1,
                  maxLines: 3,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => widget.onSend?.call(),
                  decoration: InputDecoration(
                    hintText: widget.hintText,
                    hintStyle: const TextStyle(
                      fontSize: 13,
                      color: Color(0xFF94A3B8),
                    ),
                    isDense: true,
                    filled: true,
                    fillColor: const Color(0xFFF8FAFC),
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 14,
                      vertical: 10,
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(22),
                      borderSide: const BorderSide(color: Color(0xFFE2E8F0)),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(22),
                      borderSide: const BorderSide(color: Color(0xFFE2E8F0)),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 6),
              IconButton(
                tooltip: 'Send note',
                onPressed: widget.busy ? null : widget.onSend,
                style: IconButton.styleFrom(
                  backgroundColor: const Color(0xFF0D9488),
                  foregroundColor: Colors.white,
                ),
                icon: const Icon(Icons.send_rounded, size: 19),
              ),
            ],
          ),
        ],
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          spacing: 8,
          runSpacing: 6,
          children: [
            FilledButton.icon(
              onPressed: _recording ? null : _toggleListen,
              icon: Icon(
                _listening ? Icons.stop_rounded : Icons.mic_rounded,
                size: 18,
              ),
              label: Text(
                _listening ? 'Stop Speaking' : 'Speak (Voice → Words)',
                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
              ),
              style: FilledButton.styleFrom(
                backgroundColor: _listening
                    ? const Color(0xFFE11D48)
                    : const Color(0xFFCCFBF1),
                foregroundColor: _listening
                    ? Colors.white
                    : const Color(0xFF115E59),
                elevation: 0,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                ),
              ),
            ),
            if (widget.onAudioChanged != null)
              FilledButton.icon(
                onPressed: _toggleRecord,
                icon: Icon(
                  _recording
                      ? Icons.stop_circle_rounded
                      : Icons.graphic_eq_rounded,
                  size: 18,
                ),
                label: Text(
                  _recording
                      ? 'Stop (${_formatDuration(_recordSec)})'
                      : 'Record Voice',
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                style: FilledButton.styleFrom(
                  backgroundColor: _recording
                      ? const Color(0xFFE11D48)
                      : const Color(0xFFE0F2FE),
                  foregroundColor: _recording
                      ? Colors.white
                      : const Color(0xFF0369A1),
                  elevation: 0,
                  padding:
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(10),
                  ),
                ),
              ),
          ],
        ),
        const SizedBox(height: 8),
        TextField(
          controller: widget.controller,
          maxLines: widget.maxLines,
          minLines: 2,
          decoration: InputDecoration(
            hintText: widget.hintText,
            hintStyle: const TextStyle(fontSize: 13, color: Color(0xFF94A3B8)),
            filled: true,
            fillColor: Colors.white,
            contentPadding: const EdgeInsets.all(12),
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: const BorderSide(color: Color(0xFFCBD5E1)),
            ),
          ),
        ),
        if (_attachment != null) ...[
          const SizedBox(height: 6),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            decoration: BoxDecoration(
              color: const Color(0xFFF0F9FF),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: const Color(0xFFBAE6FD)),
            ),
            child: Row(
              children: [
                IconButton(
                  visualDensity: VisualDensity.compact,
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(),
                  icon: Icon(
                    _playing
                        ? Icons.pause_circle_filled_rounded
                        : Icons.play_circle_filled_rounded,
                    color: const Color(0xFF0284C7),
                    size: 26,
                  ),
                  onPressed: _togglePlayPreview,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    '🎙️ Voice clip · ${_formatDuration(_attachment!.durationSec)}',
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: Color(0xFF0C4A6E),
                    ),
                  ),
                ),
                IconButton(
                  visualDensity: VisualDensity.compact,
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(),
                  tooltip: 'Remove voice clip',
                  icon: const Icon(
                    Icons.close_rounded,
                    size: 18,
                    color: Color(0xFF64748B),
                  ),
                  onPressed: _clearAttachment,
                ),
              ],
            ),
          ),
        ],
        if (_listening && _interim.isNotEmpty) ...[
          const SizedBox(height: 6),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            decoration: BoxDecoration(
              color: const Color(0xFFF0FDFA),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: const Color(0xFF99F6E4)),
            ),
            child: Text(
              'Hearing: $_interim',
              style: const TextStyle(
                fontSize: 12,
                fontStyle: FontStyle.italic,
                color: Color(0xFF134E4A),
              ),
            ),
          ),
        ],
        if (_error != null) ...[
          const SizedBox(height: 4),
          Text(
            _error!,
            style: const TextStyle(fontSize: 11, color: Color(0xFFBE123C)),
          ),
        ],
      ],
    );
  }
}
