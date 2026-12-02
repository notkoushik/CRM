import 'package:flutter/material.dart';
import '../services/app_updater.dart';

class UpdateDialog extends StatefulWidget {
  const UpdateDialog({super.key, required this.info});
  final AppUpdateInfo info;

  static Future<void> checkAndPrompt(
    BuildContext context, {
    bool silent = false,
  }) async {
    try {
      final result = await AppUpdater.checkForUpdate();
      if (!context.mounted) return;
      if (result.update != null) {
        await showDialog<void>(
          context: context,
          barrierDismissible: false,
          builder: (_) => UpdateDialog(info: result.update!),
        );
      } else if (!silent) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('You are on the latest version (${result.currentVersion})'),
          ),
        );
      }
    } catch (e) {
      if (!silent && context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Update check failed: $e')),
        );
      }
    }
  }

  @override
  State<UpdateDialog> createState() => _UpdateDialogState();
}

class _UpdateDialogState extends State<UpdateDialog> {
  bool _downloading = false;
  double? _progress;
  String? _error;

  Future<void> _startUpdate() async {
    setState(() {
      _downloading = true;
      _progress = 0;
      _error = null;
    });
    try {
      await AppUpdater.downloadAndInstall(
        widget.info.apkUrl,
        onProgress: (p) {
          if (mounted) setState(() => _progress = p);
        },
      );
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _downloading = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final pct = _progress != null ? '${(_progress! * 100).round()}%' : '';
    return AlertDialog(
      title: const Row(
        children: [
          Icon(Icons.system_update_rounded, color: Color(0xFF0D9488)),
          SizedBox(width: 8),
          Text(
            'Update Available',
            style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
          ),
        ],
      ),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'New version ${widget.info.latestVersion} is ready (current: ${widget.info.currentVersion}).',
              style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
            ),
            if (widget.info.releaseNotes.isNotEmpty) ...[
              const SizedBox(height: 10),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: const Color(0xFFF8FAFC),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: const Color(0xFFE2E8F0)),
                ),
                child: Text(
                  widget.info.releaseNotes,
                  style: const TextStyle(fontSize: 12, color: Color(0xFF334155)),
                ),
              ),
            ],
            if (_downloading) ...[
              const SizedBox(height: 14),
              LinearProgressIndicator(
                value: _progress,
                color: const Color(0xFF0D9488),
              ),
              const SizedBox(height: 6),
              Text(
                'Downloading APK… $pct',
                style: const TextStyle(fontSize: 11, color: Color(0xFF64748B)),
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: 10),
              Text(
                _error!,
                style: const TextStyle(fontSize: 12, color: Color(0xFFBE123C)),
              ),
            ],
          ],
        ),
      ),
      actions: [
        if (!_downloading)
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Later'),
          ),
        FilledButton(
          onPressed: _downloading ? null : _startUpdate,
          style: FilledButton.styleFrom(
            backgroundColor: const Color(0xFF0D9488),
          ),
          child: Text(_downloading ? 'Downloading…' : 'Update Now'),
        ),
      ],
    );
  }
}
