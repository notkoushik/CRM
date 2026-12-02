import 'package:flutter/foundation.dart';
import '../core/api_client.dart';
import '../models/pre_lead.dart';

class PreLeadsController extends ChangeNotifier {
  PreLeadsController(this.api);

  final CrmApiClient api;

  AuthUser? user;
  bool authReady = false;
  bool authLoading = false;
  String? authError;

  List<PreLead> preLeads = [];
  List<Map<String, String>> callers = [];
  bool listLoading = false;
  String? listError;

  Future<void> bootstrapAuth() async {
    await api.init();
    try {
      final res = await api.request('GET', '/api/auth/me');
      if (res['user'] is Map<String, dynamic>) {
        user = AuthUser.fromJson(res['user'] as Map<String, dynamic>);
        await loadPreLeads();
      }
    } catch (_) {
      user = null;
    } finally {
      authReady = true;
      notifyListeners();
    }
  }

  Future<bool> login({
    required String email,
    required String password,
    String? serverUrl,
  }) async {
    authLoading = true;
    authError = null;
    notifyListeners();
    try {
      if (serverUrl != null && serverUrl.trim().isNotEmpty) {
        await api.setBaseUrl(serverUrl);
      }
      final res = await api.request(
        'POST',
        '/api/auth/login',
        body: {'email': email.trim(), 'password': password},
      );
      user = AuthUser.fromJson(res['user'] as Map<String, dynamic>);
      await loadPreLeads();
      return true;
    } catch (e) {
      authError = e.toString();
      return false;
    } finally {
      authLoading = false;
      notifyListeners();
    }
  }

  Future<void> logout() async {
    try {
      await api.request('POST', '/api/auth/logout');
    } catch (_) {
      // Ignore network errors on logout
    }
    await api.clearSession();
    user = null;
    preLeads = [];
    notifyListeners();
  }

  Future<void> loadPreLeads({bool silent = false}) async {
    if (!silent && preLeads.isEmpty) {
      listLoading = true;
      notifyListeners();
    }
    try {
      final res = await api.request('GET', '/api/pre-leads');
      final rawList = (res['preLeads'] as List<dynamic>? ?? []);
      preLeads = rawList
          .map((e) => PreLead.fromJson(e as Map<String, dynamic>))
          .toList();
      final rawCallers = (res['callers'] as List<dynamic>? ?? []);
      callers = rawCallers
          .map(
            (c) => {
              'id': (c['id'] ?? '').toString(),
              'name': (c['name'] ?? '').toString(),
            },
          )
          .toList();
      listError = null;
    } catch (e) {
      listError = e.toString();
    } finally {
      listLoading = false;
      notifyListeners();
    }
  }

  void _upsertLocal(PreLead item) {
    final idx = preLeads.indexWhere((p) => p.id == item.id);
    if (idx >= 0) {
      preLeads[idx] = item;
    } else {
      preLeads.insert(0, item);
    }
    notifyListeners();
  }

  Future<({PreLead preLead, List<PreLeadNote> notes})> fetchDetail(
    String id,
  ) async {
    final res = await api.request('GET', '/api/pre-leads/$id');
    final lead = PreLead.fromJson(res['preLead'] as Map<String, dynamic>);
    final notes = (res['notes'] as List<dynamic>? ?? [])
        .map((n) => PreLeadNote.fromJson(n as Map<String, dynamic>))
        .toList();
    if (lead.unreadCount > 0) {
      await api.request('POST', '/api/pre-leads/$id/read');
    }
    _upsertLocal(lead);
    return (preLead: lead, notes: notes);
  }

  Future<PreLead> createPreLead({
    required String phone,
    String? clientName,
    String? noteContent,
    bool usedVoice = false,
    String? audioBase64,
    String? audioMime,
    int? audioDurationSec,
    String? assignedTo,
  }) async {
    final hasText = noteContent != null && noteContent.trim().isNotEmpty;
    final hasAudio = audioBase64 != null && audioBase64.isNotEmpty;
    final res = await api.request(
      'POST',
      '/api/pre-leads',
      body: {
        'phone': phone,
        if (clientName != null && clientName.trim().isNotEmpty)
          'clientName': clientName.trim(),
        if (hasText) 'noteContent': noteContent.trim(),
        if (hasAudio && !hasText)
          'noteKind': 'voice_audio'
        else if (usedVoice)
          'noteKind': 'voice_transcript',
        if (hasAudio) 'audioBase64': audioBase64,
        if (hasAudio && audioMime != null) 'audioMime': audioMime,
        if (hasAudio && audioDurationSec != null)
          'audioDurationSec': audioDurationSec,
        if (assignedTo != null && assignedTo.isNotEmpty)
          'assignedTo': assignedTo,
      },
    );
    final lead = PreLead.fromJson(res['preLead'] as Map<String, dynamic>);
    _upsertLocal(lead);
    return lead;
  }

  Future<({PreLead preLead, List<PreLeadNote> notes})> acknowledge(
    String id,
  ) async {
    final res = await api.request('POST', '/api/pre-leads/$id/acknowledge');
    final lead = PreLead.fromJson(res['preLead'] as Map<String, dynamic>);
    final notes = (res['notes'] as List<dynamic>? ?? [])
        .map((n) => PreLeadNote.fromJson(n as Map<String, dynamic>))
        .toList();
    _upsertLocal(lead);
    return (preLead: lead, notes: notes);
  }

  Future<({PreLead preLead, List<PreLeadNote> notes})> logCall(
    String id,
  ) async {
    final res = await api.request('POST', '/api/pre-leads/$id/call', body: {});
    final lead = PreLead.fromJson(res['preLead'] as Map<String, dynamic>);
    final notes = (res['notes'] as List<dynamic>? ?? [])
        .map((n) => PreLeadNote.fromJson(n as Map<String, dynamic>))
        .toList();
    _upsertLocal(lead);
    return (preLead: lead, notes: notes);
  }

  Future<({PreLead preLead, List<PreLeadNote> notes})> addNote(
    String id, {
    required String content,
    bool usedVoice = false,
    bool logCall = false,
    String? audioBase64,
    String? audioMime,
    int? audioDurationSec,
  }) async {
    final trimmed = content.trim();
    final hasAudio = audioBase64 != null && audioBase64.isNotEmpty;
    final res = await api.request(
      'POST',
      '/api/pre-leads/$id/notes',
      body: {
        'content': trimmed,
        'noteKind': logCall
            ? 'call_attempt'
            : (hasAudio && trimmed.isEmpty
                ? 'voice_audio'
                : (usedVoice ? 'voice_transcript' : 'note')),
        'logCall': logCall,
        if (hasAudio) 'audioBase64': audioBase64,
        if (hasAudio && audioMime != null) 'audioMime': audioMime,
        if (hasAudio && audioDurationSec != null)
          'audioDurationSec': audioDurationSec,
      },
    );
    final lead = PreLead.fromJson(res['preLead'] as Map<String, dynamic>);
    final notes = (res['notes'] as List<dynamic>? ?? [])
        .map((n) => PreLeadNote.fromJson(n as Map<String, dynamic>))
        .toList();
    _upsertLocal(lead);
    return (preLead: lead, notes: notes);
  }

  Future<({PreLead preLead, List<PreLeadNote> notes})> updateStatus(
    String id,
    PreLeadStatus status, {
    String? reason,
  }) async {
    final res = await api.request(
      'PATCH',
      '/api/pre-leads/$id',
      body: {
        'status': status.apiValue,
        if (reason != null && reason.trim().isNotEmpty)
          'statusReason': reason.trim(),
      },
    );
    final lead = PreLead.fromJson(res['preLead'] as Map<String, dynamic>);
    final notes = (res['notes'] as List<dynamic>? ?? [])
        .map((n) => PreLeadNote.fromJson(n as Map<String, dynamic>))
        .toList();
    _upsertLocal(lead);
    return (preLead: lead, notes: notes);
  }

  Future<({PreLead preLead, List<PreLeadNote> notes})> convertToLead(
    String id, {
    String? companyName,
    String? contactName,
  }) async {
    final res = await api.request(
      'POST',
      '/api/pre-leads/$id/convert',
      body: {
        if (companyName != null && companyName.trim().isNotEmpty)
          'companyName': companyName.trim(),
        if (contactName != null && contactName.trim().isNotEmpty)
          'contactName': contactName.trim(),
        'intent': 'Warm',
      },
    );
    final lead = PreLead.fromJson(res['preLead'] as Map<String, dynamic>);
    final notes = (res['notes'] as List<dynamic>? ?? [])
        .map((n) => PreLeadNote.fromJson(n as Map<String, dynamic>))
        .toList();
    _upsertLocal(lead);
    return (preLead: lead, notes: notes);
  }
}
