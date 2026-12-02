import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../models/pre_lead.dart';
import '../providers/pre_leads_controller.dart';
import 'pre_lead_detail_screen.dart';
import 'update_dialog.dart';
import 'voice_note_composer.dart';

enum _PreLeadTab { active, multiCall, converted, closed }

class PreLeadsScreen extends StatefulWidget {
  const PreLeadsScreen({super.key, required this.controller});
  final PreLeadsController controller;

  @override
  State<PreLeadsScreen> createState() => _PreLeadsScreenState();
}

class _PreLeadsScreenState extends State<PreLeadsScreen> {
  _PreLeadTab _tab = _PreLeadTab.active;
  String _search = '';
  String? _selectedId;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        UpdateDialog.checkAndPrompt(context, silent: true);
      }
    });
  }

  List<PreLead> get _filtered {
    final all = widget.controller.preLeads;
    final byTab = all.where((p) {
      switch (_tab) {
        case _PreLeadTab.active:
          return p.status.isActive;
        case _PreLeadTab.multiCall:
          return p.status.isActive && p.callCount >= 2;
        case _PreLeadTab.converted:
          return p.status == PreLeadStatus.converted;
        case _PreLeadTab.closed:
          return p.status.isClosed;
      }
    });

    final q = _search.trim().toLowerCase();
    if (q.isEmpty) return byTab.toList();
    return byTab
        .where(
          (p) =>
              p.phone.toLowerCase().contains(q) ||
              p.clientName.toLowerCase().contains(q) ||
              (p.latestNotePreview ?? '').toLowerCase().contains(q),
        )
        .toList();
  }

  Future<void> _openQuickAddSheet() async {
    final phoneCtrl = TextEditingController();
    final nameCtrl = TextEditingController();
    final noteCtrl = TextEditingController();
    bool usedVoice = false;
    VoiceAudioAttachment? audio;
    bool saving = false;
    String? error;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) {
          return Padding(
            padding: EdgeInsets.fromLTRB(
              18,
              18,
              18,
              18 + MediaQuery.of(ctx).viewInsets.bottom,
            ),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text(
                    'Quick Add WhatsApp Number',
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Paste the number and speak your note — no extra fields required.',
                    style: TextStyle(fontSize: 12, color: Color(0xFF64748B)),
                  ),
                  const SizedBox(height: 14),
                  TextField(
                    controller: phoneCtrl,
                    keyboardType: TextInputType.phone,
                    autofocus: true,
                    decoration: const InputDecoration(
                      labelText: 'WhatsApp Number *',
                      hintText: '+91 98765 43210 or wa.me/...',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: nameCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Client Name (optional)',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 12),
                  VoiceNoteComposer(
                    controller: noteCtrl,
                    onVoiceUsed: () => usedVoice = true,
                    onAudioChanged: (a) => audio = a,
                  ),
                  if (error != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      error!,
                      style: const TextStyle(
                        color: Color(0xFFBE123C),
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                  const SizedBox(height: 14),
                  FilledButton(
                    onPressed: saving
                        ? null
                        : () async {
                            final cleaned = extractWhatsAppPhone(phoneCtrl.text);
                            if (cleaned.replaceAll(RegExp(r'\D'), '').length < 6) {
                              setSheetState(() => error = 'Enter a valid WhatsApp number.');
                              return;
                            }
                            setSheetState(() {
                              saving = true;
                              error = null;
                            });
                            try {
                              await widget.controller.createPreLead(
                                phone: phoneCtrl.text,
                                clientName: nameCtrl.text,
                                noteContent: noteCtrl.text,
                                usedVoice: usedVoice,
                                audioBase64: audio?.base64,
                                audioMime: audio?.mime,
                                audioDurationSec: audio?.durationSec,
                              );
                              if (ctx.mounted) Navigator.pop(ctx);
                            } catch (e) {
                              setSheetState(() {
                                saving = false;
                                error = e.toString();
                              });
                            }
                          },
                    style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xFF0D9488),
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    child: Text(
                      saving ? 'Adding…' : '+ Add to Pre-Leads',
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    final items = _filtered;

    return Scaffold(
      backgroundColor: const Color(0xFFF8FAFC),
      appBar: AppBar(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.white,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Pre-Leads',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
            ),
            Text(
              '${c.user?.name ?? ''} (${c.user?.displayRole ?? ''})',
              style: const TextStyle(fontSize: 11, color: Color(0xFF64748B)),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Check for Updates',
            icon: const Icon(Icons.system_update_rounded),
            onPressed: () => UpdateDialog.checkAndPrompt(context),
          ),
          IconButton(
            tooltip: 'Refresh',
            icon: const Icon(Icons.refresh_rounded),
            onPressed: () => c.loadPreLeads(silent: true),
          ),
          IconButton(
            tooltip: 'Sign out',
            icon: const Icon(Icons.logout_rounded),
            onPressed: () => c.logout(),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _openQuickAddSheet,
        backgroundColor: const Color(0xFF0D9488),
        foregroundColor: Colors.white,
        icon: const Icon(Icons.add_rounded),
        label: const Text('Add WhatsApp', style: TextStyle(fontWeight: FontWeight.w700)),
      ),
      body: LayoutBuilder(
        builder: (context, constraints) {
          final isUnfolded = constraints.maxWidth >= 600;
          final selected = items.isEmpty
              ? null
              : items.firstWhere(
                  (p) => p.id == _selectedId,
                  orElse: () => items.first,
                );

          final listColumn = Column(
            children: [
              Container(
                color: Colors.white,
                padding: const EdgeInsets.fromLTRB(14, 8, 14, 12),
                child: Column(
                  children: [
                    TextField(
                      onChanged: (v) => setState(() => _search = v),
                      decoration: InputDecoration(
                        hintText: 'Search number, name, or note…',
                        prefixIcon: const Icon(Icons.search_rounded, size: 20),
                        isDense: true,
                        filled: true,
                        fillColor: const Color(0xFFF8FAFC),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: const BorderSide(color: Color(0xFFE2E8F0)),
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                    SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(
                        children: [
                          _tabChip(_PreLeadTab.active, 'Active'),
                          const SizedBox(width: 6),
                          _tabChip(_PreLeadTab.multiCall, '2+ Calls'),
                          const SizedBox(width: 6),
                          _tabChip(_PreLeadTab.converted, 'Converted'),
                          const SizedBox(width: 6),
                          _tabChip(_PreLeadTab.closed, 'Closed'),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const Divider(height: 1),
              Expanded(
                child: c.listLoading && items.isEmpty
                    ? const Center(child: CircularProgressIndicator())
                    : RefreshIndicator(
                        onRefresh: () => c.loadPreLeads(silent: true),
                        child: items.isEmpty
                            ? ListView(
                                children: const [
                                  SizedBox(height: 80),
                                  Center(
                                    child: Text(
                                      'No Pre-Leads here yet.\nTap "+ Add WhatsApp" to add one.',
                                      textAlign: TextAlign.center,
                                      style: TextStyle(color: Color(0xFF64748B)),
                                    ),
                                  ),
                                ],
                              )
                            : ListView.builder(
                                padding: const EdgeInsets.fromLTRB(12, 10, 12, 88),
                                itemCount: items.length,
                                itemBuilder: (context, index) {
                                  final item = items[index];
                                  final waUri = buildWhatsAppUri(item.phone);
                                  final isSelected = isUnfolded && selected?.id == item.id;
                                  return Card(
                                    elevation: 0,
                                    margin: const EdgeInsets.only(bottom: 10),
                                    color: isSelected
                                        ? const Color(0xFFF0FDFA)
                                        : (item.needsCallerAck
                                            ? const Color(0xFFFFFBEB)
                                            : Colors.white),
                                    shape: RoundedRectangleBorder(
                                      borderRadius: BorderRadius.circular(16),
                                      side: BorderSide(
                                        width: isSelected ? 1.5 : 1,
                                        color: isSelected
                                            ? const Color(0xFF0D9488)
                                            : (item.needsCallerAck
                                                ? const Color(0xFFFCD34D)
                                                : const Color(0xFFE2E8F0)),
                                      ),
                                    ),
                                    child: InkWell(
                                      borderRadius: BorderRadius.circular(16),
                                      onTap: () {
                                        if (isUnfolded) {
                                          setState(() => _selectedId = item.id);
                                        } else {
                                          Navigator.push(
                                            context,
                                            MaterialPageRoute(
                                              builder: (_) => PreLeadDetailScreen(
                                                controller: c,
                                                initialPreLead: item,
                                              ),
                                            ),
                                          );
                                        }
                                      },
                                      child: Padding(
                                        padding: const EdgeInsets.all(14),
                                        child: Column(
                                          crossAxisAlignment: CrossAxisAlignment.start,
                                          children: [
                                            Row(
                                              children: [
                                                Expanded(
                                                  child: Text(
                                                    item.phone,
                                                    style: const TextStyle(
                                                      fontSize: 16,
                                                      fontWeight: FontWeight.w800,
                                                      color: Color(0xFF0F172A),
                                                    ),
                                                  ),
                                                ),
                                                if (item.unreadCount > 0)
                                                  Container(
                                                    margin: const EdgeInsets.only(right: 6),
                                                    padding: const EdgeInsets.symmetric(
                                                      horizontal: 7,
                                                      vertical: 2,
                                                    ),
                                                    decoration: BoxDecoration(
                                                      color: const Color(0xFFE11D48),
                                                      borderRadius: BorderRadius.circular(999),
                                                    ),
                                                    child: Text(
                                                      '${item.unreadCount} new',
                                                      style: const TextStyle(
                                                        color: Colors.white,
                                                        fontSize: 10,
                                                        fontWeight: FontWeight.w800,
                                                      ),
                                                    ),
                                                  ),
                                                if (waUri != null)
                                                  IconButton(
                                                    visualDensity: VisualDensity.compact,
                                                    icon: const Icon(
                                                      Icons.chat_rounded,
                                                      size: 20,
                                                      color: Color(0xFF059669),
                                                    ),
                                                    onPressed: () => launchUrl(
                                                      waUri,
                                                      mode: LaunchMode.externalApplication,
                                                    ),
                                                  ),
                                              ],
                                            ),
                                            if (item.clientName.isNotEmpty)
                                              Text(
                                                item.clientName,
                                                style: const TextStyle(
                                                  fontSize: 13,
                                                  fontWeight: FontWeight.w600,
                                                  color: Color(0xFF334155),
                                                ),
                                              ),
                                            const SizedBox(height: 8),
                                            Wrap(
                                              spacing: 6,
                                              runSpacing: 6,
                                              children: [
                                                _pill(
                                                  item.status.label,
                                                  const Color(0xFFF1F5F9),
                                                  const Color(0xFF334155),
                                                ),
                                                if (item.needsCallerAck && item.status.isActive)
                                                  _pill(
                                                    'Needs Ack',
                                                    const Color(0xFFFFE4E6),
                                                    const Color(0xFF9F1239),
                                                  )
                                                else if (item.acknowledgedByName != null)
                                                  _pill(
                                                    '✓ Ack: ${item.acknowledgedByName}',
                                                    const Color(0xFFECFDF5),
                                                    const Color(0xFF065F46),
                                                  ),
                                                _pill(
                                                  '📞 ${item.callCount} call${item.callCount == 1 ? '' : 's'}',
                                                  item.callCount >= 2 && item.status.isActive
                                                      ? const Color(0xFFFEF3C7)
                                                      : const Color(0xFFF8FAFC),
                                                  item.callCount >= 2 && item.status.isActive
                                                      ? const Color(0xFF92400E)
                                                      : const Color(0xFF475569),
                                                ),
                                              ],
                                            ),
                                            if (item.latestNotePreview != null &&
                                                item.latestNotePreview!.isNotEmpty) ...[
                                              const SizedBox(height: 8),
                                              Text(
                                                '${item.latestNoteAuthor ?? 'Team'}: ${item.latestNotePreview}',
                                                maxLines: 1,
                                                overflow: TextOverflow.ellipsis,
                                                style: const TextStyle(
                                                  fontSize: 12,
                                                  color: Color(0xFF475569),
                                                ),
                                              ),
                                            ],
                                          ],
                                        ),
                                      ),
                                    ),
                                  );
                                },
                              ),
                      ),
              ),
            ],
          );

          if (!isUnfolded) return listColumn;

          return Row(
            children: [
              SizedBox(width: 340, child: listColumn),
              const VerticalDivider(width: 1),
              Expanded(
                child: selected == null
                    ? const Center(
                        child: Text(
                          'Select a Pre-Lead to view notes & actions',
                          style: TextStyle(color: Color(0xFF64748B)),
                        ),
                      )
                    : PreLeadDetailScreen(
                        controller: c,
                        initialPreLead: selected,
                        embedded: true,
                      ),
              ),
            ],
          );
        },
      ),
    );
  }

  Widget _tabChip(_PreLeadTab tab, String label) {
    final selected = _tab == tab;
    return ChoiceChip(
      label: Text(label),
      selected: selected,
      selectedColor: const Color(0xFF0D9488),
      labelStyle: TextStyle(
        fontSize: 12,
        fontWeight: FontWeight.w700,
        color: selected ? Colors.white : const Color(0xFF334155),
      ),
      onSelected: (_) => setState(() => _tab = tab),
    );
  }

  Widget _pill(String text, Color bg, Color fg) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(
        text,
        style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: fg),
      ),
    );
  }
}
