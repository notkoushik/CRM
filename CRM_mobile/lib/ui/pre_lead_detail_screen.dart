import 'dart:io';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../models/pre_lead.dart';
import '../providers/pre_leads_controller.dart';
import 'voice_note_composer.dart';

class PreLeadDetailScreen extends StatefulWidget {
  const PreLeadDetailScreen({
    super.key,
    required this.controller,
    required this.initialPreLead,
    this.embedded = false,
  });

  final PreLeadsController controller;
  final PreLead initialPreLead;
  final bool embedded;

  @override
  State<PreLeadDetailScreen> createState() => _PreLeadDetailScreenState();
}

class _PreLeadDetailScreenState extends State<PreLeadDetailScreen> {
  late PreLead _lead;
  List<PreLeadNote> _notes = [];
  bool _loading = true;
  bool _busy = false;
  final _replyCtrl = TextEditingController();
  bool _usedVoice = false;
  VoiceAudioAttachment? _audio;
  int _composerResetKey = 0;
  final AudioPlayer _timelinePlayer = AudioPlayer();
  String? _playingNoteId;
  String? _loadingAudioNoteId;

  static const _quickChips = [
    ("Didn't pick up", "Called client on WhatsApp number — didn't pick up."),
    ('Call back later', 'Spoke briefly — client asked to call back later.'),
    ('Interested → Ready', 'Client is interested and ready to convert into a Lead.'),
  ];

  @override
  void initState() {
    super.initState();
    _lead = widget.initialPreLead;
    _timelinePlayer.onPlayerComplete.listen((_) {
      if (mounted) setState(() => _playingNoteId = null);
    });
    _load();
  }

  @override
  void dispose() {
    _timelinePlayer.dispose();
    _replyCtrl.dispose();
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant PreLeadDetailScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialPreLead.id != widget.initialPreLead.id) {
      _lead = widget.initialPreLead;
      _notes = [];
      _replyCtrl.clear();
      _usedVoice = false;
      _load();
    }
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await widget.controller.fetchDetail(_lead.id);
      if (!mounted) return;
      setState(() {
        _lead = res.preLead;
        _notes = res.notes;
      });
    } catch (e) {
      _showSnack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _showSnack(String msg, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg),
        backgroundColor: isError ? const Color(0xFFBE123C) : const Color(0xFF0F766E),
      ),
    );
  }

  Future<void> _runAction(Future<({PreLead preLead, List<PreLeadNote> notes})> Function() fn, String okMsg) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final res = await fn();
      if (!mounted) return;
      setState(() {
        _lead = res.preLead;
        _notes = res.notes;
      });
      _showSnack(okMsg);
    } catch (e) {
      _showSnack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _sendReply({bool logCallToo = false}) async {
    final text = _replyCtrl.text.trim();
    if ((text.isEmpty && _audio == null) || _busy) return;
    setState(() => _busy = true);
    try {
      final res = await widget.controller.addNote(
        _lead.id,
        content: text,
        usedVoice: _usedVoice,
        logCall: logCallToo,
        audioBase64: _audio?.base64,
        audioMime: _audio?.mime,
        audioDurationSec: _audio?.durationSec,
      );
      if (!mounted) return;
      _replyCtrl.clear();
      _usedVoice = false;
      _audio = null;
      _composerResetKey++;
      setState(() {
        _lead = res.preLead;
        _notes = res.notes;
      });
    } catch (e) {
      _showSnack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _togglePlayNoteAudio(PreLeadNote note) async {
    if (_playingNoteId == note.id) {
      await _timelinePlayer.stop();
      if (mounted) setState(() => _playingNoteId = null);
      return;
    }
    if (_loadingAudioNoteId != null) return;
    final rawUrl = note.audioUrl;
    if (rawUrl == null || rawUrl.isEmpty) return;

    setState(() => _loadingAudioNoteId = note.id);
    try {
      final dir = await getTemporaryDirectory();
      final cachedFile = File('${dir.path}/prelead_note_${note.id}.m4a');
      if (!await cachedFile.exists() || await cachedFile.length() == 0) {
        final bytes = await widget.controller.api.downloadBytes(rawUrl);
        await cachedFile.writeAsBytes(bytes, flush: true);
      }

      await _timelinePlayer.stop();
      await _timelinePlayer.play(DeviceFileSource(cachedFile.path));
      if (mounted) setState(() => _playingNoteId = note.id);
    } catch (e) {
      _showSnack('Could not play audio: $e', isError: true);
    } finally {
      if (mounted) setState(() => _loadingAudioNoteId = null);
    }
  }

  Future<void> _openConvertDialog() async {
    final companyCtrl = TextEditingController(
      text: _lead.companyName.isNotEmpty
          ? _lead.companyName
          : (_lead.clientName.isNotEmpty
              ? '${_lead.clientName} (${_lead.phone})'
              : 'WhatsApp Lead ${_lead.phone}'),
    );
    final contactCtrl = TextEditingController(text: _lead.clientName);

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Convert to Lead'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: contactCtrl,
              decoration: const InputDecoration(labelText: 'Client Name (optional)'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: companyCtrl,
              decoration: const InputDecoration(labelText: 'Lead / Company Name'),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: FilledButton.styleFrom(backgroundColor: const Color(0xFF059669)),
            child: const Text('Convert'),
          ),
        ],
      ),
    );

    if (confirmed == true) {
      await _runAction(
        () => widget.controller.convertToLead(
          _lead.id,
          companyName: companyCtrl.text,
          contactName: contactCtrl.text,
        ),
        'Converted to Lead!',
      );
    }
  }

  Future<void> _confirmCloseDialog(PreLeadStatus targetStatus) async {
    final isOther = targetStatus == PreLeadStatus.other;
    final reasonCtrl = TextEditingController();
    const quickReasons = [
      'Wrong Number',
      'Duplicate',
      'No Response',
      'Out of Budget',
      'Out of Scope',
    ];

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          isOther ? 'Move to Other / Close?' : 'Mark Not Interested?',
          style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
        ),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                isOther
                    ? 'Choose a reason or type one below before closing ${_lead.phone}.'
                    : 'Are you sure you want to close ${_lead.phone} as Not Interested?',
                style: const TextStyle(fontSize: 13, color: Color(0xFF475569)),
              ),
              if (isOther) ...[
                const SizedBox(height: 12),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: quickReasons
                      .map(
                        (r) => ActionChip(
                          label: Text(r, style: const TextStyle(fontSize: 11)),
                          onPressed: () => reasonCtrl.text = r,
                        ),
                      )
                      .toList(),
                ),
              ],
              const SizedBox(height: 12),
              TextField(
                controller: reasonCtrl,
                decoration: InputDecoration(
                  labelText: isOther ? 'Reason (optional)' : 'Note / Reason (optional)',
                  hintText: isOther ? 'e.g. Wrong number' : 'e.g. Already using another vendor',
                  border: const OutlineInputBorder(),
                ),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: FilledButton.styleFrom(
              backgroundColor: isOther
                  ? const Color(0xFF475569)
                  : const Color(0xFFBE123C),
            ),
            child: Text(isOther ? 'Move to Other' : 'Confirm Close'),
          ),
        ],
      ),
    );

    if (confirmed == true && mounted) {
      final reason = reasonCtrl.text.trim();
      await _runAction(
        () => widget.controller.updateStatus(
          _lead.id,
          targetStatus,
          reason: reason.isNotEmpty
              ? reason
              : (isOther ? 'Closed from mobile' : null),
        ),
        isOther ? 'Moved to Other' : 'Marked Not Interested',
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final waUri = buildWhatsAppUri(_lead.phone);
    final telUri = Uri.parse('tel:${_lead.phone}');

    return Scaffold(
      backgroundColor: const Color(0xFFF8FAFC),
      appBar: AppBar(
        automaticallyImplyLeading: !widget.embedded,
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.white,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              _lead.phone,
              style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
            ),
            Text(
              '${_lead.status.label} · ${_lead.callCount} call${_lead.callCount == 1 ? '' : 's'}',
              style: const TextStyle(fontSize: 12, color: Color(0xFF64748B)),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Copy number',
            icon: const Icon(Icons.copy_rounded, size: 20),
            onPressed: () {
              Clipboard.setData(ClipboardData(text: _lead.phone));
              _showSnack('Copied ${_lead.phone}');
            },
          ),
          if (waUri != null)
            IconButton(
              tooltip: 'Open WhatsApp',
              icon: const Icon(Icons.chat_rounded, color: Color(0xFF059669)),
              onPressed: () => launchUrl(waUri, mode: LaunchMode.externalApplication),
            ),
          IconButton(
            tooltip: 'Call',
            icon: const Icon(Icons.call_rounded, color: Color(0xFF0284C7)),
            onPressed: () => launchUrl(telUri),
          ),
        ],
      ),
      body: Column(
        children: [
          // Acknowledge + Quick Actions Header (hidden while keyboard is open to prevent overflow)
          if (MediaQuery.of(context).viewInsets.bottom == 0)
            Container(
            width: double.infinity,
            color: Colors.white,
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_lead.needsCallerAck && _lead.status.isActive)
                  Container(
                    margin: const EdgeInsets.only(bottom: 10),
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFFFBEB),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: const Color(0xFFFCD34D)),
                    ),
                    child: Wrap(
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 10,
                      runSpacing: 8,
                      children: [
                        const Text(
                          'Waiting for Caller Acknowledgement',
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w700,
                            color: Color(0xFF78350F),
                          ),
                        ),
                        FilledButton(
                          onPressed: _busy
                              ? null
                              : () => _runAction(
                                    () => widget.controller.acknowledge(_lead.id),
                                    'Acknowledged!',
                                  ),
                          style: FilledButton.styleFrom(
                            backgroundColor: const Color(0xFF0D9488),
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                          ),
                          child: const Text(
                            '✓ Acknowledge',
                            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800),
                          ),
                        ),
                      ],
                    ),
                  ),
                if (_lead.status.isActive && _lead.callCount >= 2)
                  Container(
                    margin: const EdgeInsets.only(bottom: 10),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFFF1F2),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: const Color(0xFFFECDD3)),
                    ),
                    child: Text(
                      '${_lead.callCount} calls logged without conversion. Mark Not Interested / Other or Convert.',
                      style: const TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: Color(0xFF9F1239),
                      ),
                    ),
                  ),
                if (_lead.status.isActive)
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      OutlinedButton.icon(
                        onPressed: _busy
                            ? null
                            : () => _runAction(
                                  () => widget.controller.logCall(_lead.id),
                                  'Call logged!',
                                ),
                        icon: const Icon(Icons.phone_forwarded_rounded, size: 16),
                        label: const Text('+1 Call'),
                      ),
                      FilledButton.icon(
                        onPressed: _busy ? null : _openConvertDialog,
                        icon: const Icon(Icons.rocket_launch_rounded, size: 16),
                        label: const Text('Convert to Lead'),
                        style: FilledButton.styleFrom(
                          backgroundColor: const Color(0xFF059669),
                        ),
                      ),
                      if (widget.controller.user?.isAdmin ?? false)
                        OutlinedButton(
                          onPressed: _busy
                              ? null
                              : () => _confirmCloseDialog(PreLeadStatus.notInterested),
                          style: OutlinedButton.styleFrom(
                            foregroundColor: const Color(0xFFBE123C),
                          ),
                          child: const Text('Not Interested'),
                        ),
                      OutlinedButton(
                        onPressed: _busy
                            ? null
                            : () => _confirmCloseDialog(PreLeadStatus.other),
                        child: const Text('Other'),
                      ),
                    ],
                  )
                else if (_lead.status == PreLeadStatus.converted)
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: const Color(0xFFECFDF5),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      '✓ Converted to Lead${_lead.convertedCompanyName != null ? ': ${_lead.convertedCompanyName}' : ''}',
                      style: const TextStyle(
                        fontWeight: FontWeight.w700,
                        color: Color(0xFF065F46),
                      ),
                    ),
                  )
                else if (_lead.status.isClosed)
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: const Color(0xFFF1F5F9),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: const Color(0xFFCBD5E1)),
                    ),
                    child: Wrap(
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 10,
                      runSpacing: 8,
                      children: [
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              'Closed · ${_lead.status.label}',
                              style: const TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w800,
                                color: Color(0xFF334155),
                              ),
                            ),
                            if (_lead.statusReason.trim().isNotEmpty)
                              Padding(
                                padding: const EdgeInsets.only(top: 2),
                                child: Text(
                                  'Reason: ${_lead.statusReason}',
                                  style: const TextStyle(
                                    fontSize: 11,
                                    color: Color(0xFF64748B),
                                  ),
                                ),
                              ),
                          ],
                        ),
                        FilledButton.icon(
                          onPressed: _busy
                              ? null
                              : () => _runAction(
                                    () => widget.controller.updateStatus(
                                      _lead.id,
                                      PreLeadStatus.inProgress,
                                      reason: 'Reopened from mobile',
                                    ),
                                    'Pre-lead reopened!',
                                  ),
                          icon: const Icon(Icons.replay_rounded, size: 16),
                          label: const Text(
                            'Reopen Pre-Lead',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          style: FilledButton.styleFrom(
                            backgroundColor: const Color(0xFF0D9488),
                            padding: const EdgeInsets.symmetric(
                              horizontal: 14,
                              vertical: 8,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),

          const Divider(height: 1),

          // Notes Timeline
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : RefreshIndicator(
                    onRefresh: _load,
                    child: ListView.builder(
                      padding: const EdgeInsets.all(14),
                      itemCount: _notes.length,
                      itemBuilder: (context, index) {
                        final note = _notes[index];
                        if (note.isMilestone) {
                          return Padding(
                            padding: const EdgeInsets.symmetric(vertical: 4),
                            child: Row(
                              children: [
                                const Icon(Icons.circle, size: 6, color: Color(0xFF94A3B8)),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    '${note.content} · ${formatRelativeTime(note.createdAt)}',
                                    style: const TextStyle(
                                      fontSize: 11,
                                      color: Color(0xFF64748B),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          );
                        }

                        return Container(
                          margin: const EdgeInsets.only(bottom: 10),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: const Color(0xFFE2E8F0)),
                          ),
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(11),
                            child: IntrinsicHeight(
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  Container(
                                    width: 4,
                                    color: note.isAdminAuthor
                                        ? const Color(0xFF9333EA)
                                        : const Color(0xFF0D9488),
                                  ),
                                  Expanded(
                                    child: Padding(
                                      padding: const EdgeInsets.all(12),
                                      child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Text(
                                    note.authorName,
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w800,
                                      fontSize: 12,
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 6,
                                      vertical: 2,
                                    ),
                                    decoration: BoxDecoration(
                                      color: note.isAdminAuthor
                                          ? const Color(0xFFFAF5FF)
                                          : const Color(0xFFF0FDFA),
                                      borderRadius: BorderRadius.circular(6),
                                    ),
                                    child: Text(
                                      note.isAdminAuthor ? 'Admin' : 'Caller',
                                      style: TextStyle(
                                        fontSize: 10,
                                        fontWeight: FontWeight.w700,
                                        color: note.isAdminAuthor
                                            ? const Color(0xFF6B21A8)
                                            : const Color(0xFF115E59),
                                      ),
                                    ),
                                  ),
                                  const Spacer(),
                                  Text(
                                    formatRelativeTime(note.createdAt),
                                    style: const TextStyle(
                                      fontSize: 11,
                                      color: Color(0xFF94A3B8),
                                    ),
                                  ),
                                ],
                              ),
                              if (note.content.isNotEmpty) ...[
                                const SizedBox(height: 6),
                                Text(
                                  note.content,
                                  style: const TextStyle(
                                    fontSize: 14,
                                    height: 1.4,
                                    color: Color(0xFF1E293B),
                                  ),
                                ),
                              ],
                              if (note.hasAudio)
                                Padding(
                                  padding: const EdgeInsets.only(top: 8),
                                  child: InkWell(
                                    onTap: (note.audioUrl != null &&
                                            note.audioUrl!.isNotEmpty)
                                        ? () => _togglePlayNoteAudio(note)
                                        : null,
                                    borderRadius: BorderRadius.circular(8),
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 10,
                                        vertical: 6,
                                      ),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFFF0F9FF),
                                        borderRadius: BorderRadius.circular(8),
                                        border: Border.all(
                                          color: const Color(0xFFBAE6FD),
                                        ),
                                      ),
                                      child: Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          if (_loadingAudioNoteId == note.id)
                                            const SizedBox(
                                              width: 18,
                                              height: 18,
                                              child: CircularProgressIndicator(
                                                strokeWidth: 2,
                                                color: Color(0xFF0284C7),
                                              ),
                                            )
                                          else
                                            Icon(
                                              _playingNoteId == note.id
                                                  ? Icons.stop_circle_rounded
                                                  : Icons.play_circle_fill_rounded,
                                              size: 20,
                                              color: const Color(0xFF0284C7),
                                            ),
                                          const SizedBox(width: 6),
                                          Text(
                                            _loadingAudioNoteId == note.id
                                                ? 'Loading Voice…'
                                                : (_playingNoteId == note.id
                                                    ? 'Stop Voice Clip'
                                                    : 'Play Voice Clip'),
                                            style: const TextStyle(
                                              fontSize: 11,
                                              fontWeight: FontWeight.w700,
                                              color: Color(0xFF0C4A6E),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                  ),
          ),

          // Bottom Voice Reply Composer
          if (_lead.status.isActive)
            Container(
              color: Colors.white,
              padding: EdgeInsets.fromLTRB(
                14,
                10,
                14,
                12 + MediaQuery.of(context).padding.bottom,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: _quickChips.map((chip) {
                        return Padding(
                          padding: const EdgeInsets.only(right: 6, bottom: 8),
                          child: ActionChip(
                            label: Text(chip.$1, style: const TextStyle(fontSize: 11)),
                            onPressed: () {
                              _replyCtrl.text = chip.$2;
                              _usedVoice = false;
                            },
                          ),
                        );
                      }).toList(),
                    ),
                  ),
                  VoiceNoteComposer(
                    key: ValueKey(_composerResetKey),
                    controller: _replyCtrl,
                    onVoiceUsed: () => _usedVoice = true,
                    onAudioChanged: (a) => _audio = a,
                    maxLines: 2,
                  ),
                  const SizedBox(height: 8),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      OutlinedButton(
                        onPressed: _busy ? null : () => _sendReply(logCallToo: true),
                        child: const Text('Save & +1 Call'),
                      ),
                      const SizedBox(width: 8),
                      FilledButton(
                        onPressed: _busy ? null : () => _sendReply(logCallToo: false),
                        style: FilledButton.styleFrom(
                          backgroundColor: const Color(0xFF0D9488),
                        ),
                        child: const Text('Send Note'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
