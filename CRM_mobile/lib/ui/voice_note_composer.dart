import 'package:flutter/material.dart';
import 'package:speech_to_text/speech_to_text.dart';
import '../models/pre_lead.dart';

class VoiceNoteComposer extends StatefulWidget {
  const VoiceNoteComposer({
    super.key,
    required this.controller,
    required this.onVoiceUsed,
    this.hintText = 'Tap Speak to convert voice to words, or type…',
    this.maxLines = 3,
  });

  final TextEditingController controller;
  final VoidCallback onVoiceUsed;
  final String hintText;
  final int maxLines;

  @override
  State<VoiceNoteComposer> createState() => _VoiceNoteComposerState();
}

class _VoiceNoteComposerState extends State<VoiceNoteComposer> {
  final SpeechToText _speech = SpeechToText();
  bool _listening = false;
  String _interim = '';
  String? _error;

  @override
  void dispose() {
    if (_listening) {
      _speech.stop();
    }
    super.dispose();
  }

  Future<void> _toggleListen() async {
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

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          spacing: 8,
          runSpacing: 6,
          children: [
            FilledButton.icon(
              onPressed: _toggleListen,
              icon: Icon(_listening ? Icons.stop_rounded : Icons.mic_rounded, size: 18),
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
