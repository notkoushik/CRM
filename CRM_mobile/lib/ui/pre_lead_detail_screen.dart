import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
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

  static const _quickChips = [
    ("Didn't pick up", "Called client on WhatsApp number — didn't pick up."),
    ('Call back later', 'Spoke briefly — client asked to call back later.'),
    ('Interested → Ready', 'Client is interested and ready to convert into a Lead.'),
  ];

  @override
  void initState() {
    super.initState();
    _lead = widget.initialPreLead;
    _load();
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

  @override
  void dispose() {
    _replyCtrl.dispose();
    super.dispose();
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
    if (text.isEmpty || _busy) return;
    setState(() => _busy = true);
    try {
      final res = await widget.controller.addNote(
        _lead.id,
        content: text,
        usedVoice: _usedVoice,
        logCall: logCallToo,
      );
      if (!mounted) return;
      _replyCtrl.clear();
      _usedVoice = false;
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
          // Acknowledge + Quick Actions Header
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
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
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
                        const SizedBox(width: 8),
                        FilledButton.icon(
                          onPressed: _busy ? null : _openConvertDialog,
                          icon: const Icon(Icons.rocket_launch_rounded, size: 16),
                          label: const Text('Convert to Lead'),
                          style: FilledButton.styleFrom(
                            backgroundColor: const Color(0xFF059669),
                          ),
                        ),
                        const SizedBox(width: 8),
                        OutlinedButton(
                          onPressed: _busy
                              ? null
                              : () => _runAction(
                                    () => widget.controller.updateStatus(
                                      _lead.id,
                                      PreLeadStatus.notInterested,
                                    ),
                                    'Marked Not Interested',
                                  ),
                          style: OutlinedButton.styleFrom(
                            foregroundColor: const Color(0xFFBE123C),
                          ),
                          child: const Text('Not Interested'),
                        ),
                        const SizedBox(width: 8),
                        OutlinedButton(
                          onPressed: _busy
                              ? null
                              : () => _runAction(
                                    () => widget.controller.updateStatus(
                                      _lead.id,
                                      PreLeadStatus.other,
                                      reason: 'Closed from mobile',
                                    ),
                                    'Moved to Other',
                                  ),
                          child: const Text('Other'),
                        ),
                      ],
                    ),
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
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(12),
                            border: Border(
                              left: BorderSide(
                                width: 4,
                                color: note.isAdminAuthor
                                    ? const Color(0xFF9333EA)
                                    : const Color(0xFF0D9488),
                              ),
                              top: const BorderSide(color: Color(0xFFE2E8F0)),
                              right: const BorderSide(color: Color(0xFFE2E8F0)),
                              bottom: const BorderSide(color: Color(0xFFE2E8F0)),
                            ),
                          ),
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
                                const Padding(
                                  padding: EdgeInsets.only(top: 6),
                                  child: Text(
                                    '🎙️ Voice clip attached (playable on web CRM)',
                                    style: TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w600,
                                      color: Color(0xFF475569),
                                    ),
                                  ),
                                ),
                            ],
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
                    controller: _replyCtrl,
                    onVoiceUsed: () => _usedVoice = true,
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
