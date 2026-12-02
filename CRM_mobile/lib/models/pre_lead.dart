class AuthUser {
  const AuthUser({
    required this.id,
    required this.email,
    required this.name,
    required this.role,
  });

  final String id;
  final String email;
  final String name;
  final String role;

  bool get isAdmin => role == 'admin' || role == 'founder';
  bool get isCaller => role == 'sdr';

  String get displayRole {
    if (role == 'sdr') return 'Caller';
    if (role == 'admin' || role == 'founder') return 'Admin';
    if (role == 'developer') return 'Developer';
    return role;
  }

  factory AuthUser.fromJson(Map<String, dynamic> json) {
    return AuthUser(
      id: (json['id'] ?? '').toString(),
      email: (json['email'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      role: (json['role'] ?? 'sdr').toString(),
    );
  }
}

enum PreLeadStatus {
  newLead('new', 'New / To Call'),
  inProgress('in_progress', 'Calling'),
  followUp('follow_up', 'Follow-up'),
  converted('converted', 'Converted'),
  notInterested('not_interested', 'Not Interested'),
  other('other', 'Other / Closed');

  const PreLeadStatus(this.apiValue, this.label);
  final String apiValue;
  final String label;

  bool get isActive =>
      this == PreLeadStatus.newLead ||
      this == PreLeadStatus.inProgress ||
      this == PreLeadStatus.followUp;

  bool get isClosed =>
      this == PreLeadStatus.notInterested || this == PreLeadStatus.other;

  static PreLeadStatus fromApi(String? value) {
    return PreLeadStatus.values.firstWhere(
      (s) => s.apiValue == value,
      orElse: () => PreLeadStatus.newLead,
    );
  }
}

class PreLeadNote {
  const PreLeadNote({
    required this.id,
    required this.preLeadId,
    required this.authorId,
    required this.authorName,
    required this.authorRole,
    required this.noteKind,
    required this.content,
    required this.hasAudio,
    required this.audioUrl,
    required this.acknowledgedByName,
    required this.isUnread,
    required this.createdAt,
  });

  final String id;
  final String preLeadId;
  final String authorId;
  final String authorName;
  final String authorRole;
  final String noteKind;
  final String content;
  final bool hasAudio;
  final String? audioUrl;
  final String? acknowledgedByName;
  final bool isUnread;
  final DateTime createdAt;

  bool get isAdminAuthor => authorRole == 'admin' || authorRole == 'founder';
  bool get isMilestone =>
      noteKind == 'acknowledgement' ||
      noteKind == 'status_change' ||
      (noteKind == 'call_attempt' &&
          !hasAudio &&
          content.startsWith('Call attempt #'));

  factory PreLeadNote.fromJson(Map<String, dynamic> json) {
    return PreLeadNote(
      id: (json['id'] ?? '').toString(),
      preLeadId: (json['preLeadId'] ?? '').toString(),
      authorId: (json['authorId'] ?? '').toString(),
      authorName: (json['authorName'] ?? 'Team').toString(),
      authorRole: (json['authorRole'] ?? 'sdr').toString(),
      noteKind: (json['noteKind'] ?? 'note').toString(),
      content: (json['content'] ?? '').toString(),
      hasAudio: json['hasAudio'] == true,
      audioUrl: json['audioUrl']?.toString(),
      acknowledgedByName: json['acknowledgedByName']?.toString(),
      isUnread: json['isUnread'] == true,
      createdAt:
          DateTime.tryParse((json['createdAt'] ?? '').toString()) ??
          DateTime.now(),
    );
  }
}

class PreLead {
  const PreLead({
    required this.id,
    required this.phone,
    required this.normalizedPhone,
    required this.clientName,
    required this.companyName,
    required this.status,
    required this.statusReason,
    required this.callCount,
    required this.assignedToId,
    required this.assignedToName,
    required this.createdByName,
    required this.createdByRole,
    required this.acknowledgedByName,
    required this.acknowledgedAt,
    required this.needsCallerAck,
    required this.convertedCompanyId,
    required this.convertedCompanyName,
    required this.noteCount,
    required this.unreadCount,
    required this.latestNotePreview,
    required this.latestNoteAuthor,
    required this.updatedAt,
  });

  final String id;
  final String phone;
  final String normalizedPhone;
  final String clientName;
  final String companyName;
  final PreLeadStatus status;
  final String statusReason;
  final int callCount;
  final String? assignedToId;
  final String? assignedToName;
  final String createdByName;
  final String createdByRole;
  final String? acknowledgedByName;
  final DateTime? acknowledgedAt;
  final bool needsCallerAck;
  final String? convertedCompanyId;
  final String? convertedCompanyName;
  final int noteCount;
  final int unreadCount;
  final String? latestNotePreview;
  final String? latestNoteAuthor;
  final DateTime updatedAt;

  factory PreLead.fromJson(Map<String, dynamic> json) {
    final latest = json['latestNote'] as Map<String, dynamic>?;
    final hasAudio = latest?['hasAudio'] == true;
    final rawContent = (latest?['content'] ?? '').toString();
    final preview = latest == null
        ? null
        : (hasAudio && rawContent.isEmpty ? 'Voice Note' : rawContent);

    return PreLead(
      id: (json['id'] ?? '').toString(),
      phone: (json['phone'] ?? '').toString(),
      normalizedPhone: (json['normalizedPhone'] ?? '').toString(),
      clientName: (json['clientName'] ?? '').toString(),
      companyName: (json['companyName'] ?? '').toString(),
      status: PreLeadStatus.fromApi(json['status']?.toString()),
      statusReason: (json['statusReason'] ?? '').toString(),
      callCount: (json['callCount'] as num?)?.toInt() ?? 0,
      assignedToId: json['assignedToId']?.toString(),
      assignedToName: json['assignedToName']?.toString(),
      createdByName: (json['createdByName'] ?? 'Team').toString(),
      createdByRole: (json['createdByRole'] ?? 'admin').toString(),
      acknowledgedByName: json['acknowledgedByName']?.toString(),
      acknowledgedAt: json['acknowledgedAt'] != null
          ? DateTime.tryParse(json['acknowledgedAt'].toString())
          : null,
      needsCallerAck: json['needsCallerAck'] == true,
      convertedCompanyId: json['convertedCompanyId']?.toString(),
      convertedCompanyName: json['convertedCompanyName']?.toString(),
      noteCount: (json['noteCount'] as num?)?.toInt() ?? 0,
      unreadCount: (json['unreadCount'] as num?)?.toInt() ?? 0,
      latestNotePreview: preview,
      latestNoteAuthor: latest?['authorName']?.toString(),
      updatedAt:
          DateTime.tryParse((json['updatedAt'] ?? '').toString()) ??
          DateTime.now(),
    );
  }
}

String extractWhatsAppPhone(String raw) {
  var text = raw.trim();
  if (text.isEmpty) return '';
  text = text.replaceAll(RegExp(r'^\[[^\]]+\]\s*'), '');
  final waMatch = RegExp(
    r'(?:wa\.me\/|phone=)(\+?\d[\d\s-]{5,})',
    caseSensitive: false,
  ).firstMatch(text);
  if (waMatch != null && waMatch.group(1) != null) {
    text = waMatch.group(1)!;
  }
  final tokenMatch = RegExp(r'(\+?\d[\d\s\-().]{5,}\d)').firstMatch(text);
  final candidate = tokenMatch?.group(1) ?? text;
  final hasPlus = candidate.trim().startsWith('+');
  final digits = candidate.replaceAll(RegExp(r'\D'), '');
  if (digits.isEmpty) return '';
  return hasPlus ? '+$digits' : digits;
}

Uri? buildWhatsAppUri(String phone) {
  final digits = phone.replaceAll(RegExp(r'\D'), '');
  if (digits.length < 6) return null;
  final waDigits =
      digits.length == 10 && RegExp(r'^[6-9]').hasMatch(digits)
          ? '91$digits'
          : digits;
  return Uri.parse('https://wa.me/$waDigits');
}

String cleanSpokenTranscript(String existing, String spokenChunk) {
  final raw = spokenChunk.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (raw.isEmpty) return existing;
  final cap = '${raw[0].toUpperCase()}${raw.substring(1)}';
  final withEnd = RegExp(r'[.!?]$').hasMatch(cap) ? cap : '$cap.';
  final prev = existing.trimRight();
  if (prev.isEmpty) return withEnd;
  final needsPeriod = !RegExp(r'[.!?:\n]$').hasMatch(prev);
  return '$prev${needsPeriod ? '.' : ''} $withEnd';
}

String formatRelativeTime(DateTime date) {
  final diff = DateTime.now().difference(date);
  if (diff.inSeconds < 60) return 'just now';
  if (diff.inMinutes < 60) return '${diff.inMinutes}m ago';
  if (diff.inHours < 24) return '${diff.inHours}h ago';
  if (diff.inDays < 7) return '${diff.inDays}d ago';
  return '${date.day}/${date.month}/${date.year}';
}
