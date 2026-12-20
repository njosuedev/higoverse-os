import 'dart:typed_data';

import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import 'format.dart';
import 'media.dart';
import 'money_entry.dart';
import 'rental_wording.dart';
import 'session.dart';

// The printed car rental agreement (A4), as the website prints it
// (apps/web/lib/rental-print.ts): the company's own wording when it has
// written one, else the standard one, with {placeholders} filled from the
// rental; anything not recorded stays a line to fill in by hand.

/// The agreement's languages.
const agreementLangs = [('rw', 'Kinyarwanda'), ('en', 'English'), ('fr', 'Français')];

const _words = {
  'rw': {
    'lessor': 'UKODESHWA',
    'renter': 'UKODESHA',
    'id': 'Indangamuntu',
    'name': 'Amazina',
    'stamp': 'Umukono na kashe',
    'sign': 'Umukono',
    'date': 'Itariki',
    'tel': 'Telefoni',
    'addr': 'Aderesi',
    'cur': 'Frw',
    'qr': 'Suzuma aya masezerano muri porogaramu ya Higoverse',
  },
  'en': {
    'lessor': 'LENDER',
    'renter': 'BORROWER',
    'id': 'National ID',
    'name': 'Names',
    'stamp': 'Signature and stamp',
    'sign': 'Signature',
    'date': 'Date',
    'tel': 'Telephone',
    'addr': 'Address',
    'cur': 'Rwf',
    'qr': 'Scan in the Higoverse app to check this agreement',
  },
  'fr': {
    'lessor': 'LA SOCIÉTÉ',
    'renter': 'LE LOCATAIRE',
    'id': 'Carte d’identité',
    'name': 'Nom',
    'stamp': 'Signature et cachet',
    'sign': 'Signature',
    'date': 'Date',
    'tel': 'Téléphone',
    'addr': 'Adresse',
    'cur': 'Frw',
    'qr': 'Scannez dans l’application Higoverse pour vérifier ce contrat',
  },
};

/// Days between two YYYY-MM-DD dates, at least 1; 0 when one is missing.
int rentalDays(Object? start, Object? end) {
  final a = DateTime.tryParse('${start}T00:00:00Z'), b = DateTime.tryParse('${end}T00:00:00Z');
  if (a == null || b == null) return 0;
  final n = b.difference(a).inDays;
  return n < 1 ? 1 : n;
}

/// The deposit in total: at the agreement plus any paid later.
num depositTotal(Map r) => numOf(r['deposit_total'] ?? r['deposit']);

/// The business's address as people read it (without the map position or an
/// old-style TIN kept in the same text).
String publicAddress(Shop? shop) {
  final a = shop?.address ?? '';
  return a.startsWith('TIN:')
      ? a.split('|').skip(1).where((x) => x.startsWith('Addr:')).map((x) => x.substring(5)).join(', ')
      : a.split('|Lat:').first;
}

typedef Seg = ({String text, bool bold});

/// [text] with its {placeholders} filled (unknown ones stay as typed).
List<Seg> fillSegs(String text, Map<String, Seg> values) {
  final out = <Seg>[];
  var at = 0;
  for (final m in RegExp(r'\{([a-z_]+)\}').allMatches(text)) {
    if (m.start > at) out.add((text: text.substring(at, m.start), bold: false));
    out.add(values[m[1]] ?? (text: m[0]!, bold: false));
    at = m.end;
  }
  if (at < text.length) out.add((text: text.substring(at), bold: false));
  return out;
}

/// What each placeholder says for this rental.
Map<String, Seg> agreementValues(Map r, Shop? shop, String lang) {
  Seg val(Object? x, [int blanks = 22]) {
    final s = '${x ?? ''}'.trim();
    return s.isEmpty ? (text: '_' * blanks, bold: false) : (text: s, bold: true);
  }

  Seg day(Object? iso) {
    final m = RegExp(r'^(\d{4})-(\d{2})-(\d{2})').firstMatch('${iso ?? ''}');
    return m == null ? (text: '____ / ____ / ________', bold: false) : (text: '${m[3]} / ${m[2]} / ${m[1]}', bold: true);
  }

  final currency = '${r['currency'] ?? ''}';
  final cur = currency.isEmpty || currency == 'RWF' ? _words[lang]!['cur']! : currency;
  Seg amount(num n) => n > 0 ? (text: '${groupDigits(n)} $cur', bold: true) : (text: '${'_' * 16} $cur', bold: false);
  final n = rentalDays(r['start_date'], r['end_date']);
  final days = switch (lang) {
    'rw' => 'iminsi $n',
    'fr' => '$n jour${n == 1 ? '' : 's'}',
    _ => '$n day${n == 1 ? '' : 's'}',
  };
  return {
    'company': val(shop?.name),
    'company_tin': val(shop?.tin, 14),
    'company_phone': val(shop?.phone, 14),
    'company_address': val(publicAddress(shop)),
    'customer': val(r['customer']),
    'customer_id': val(r['customer_id_no']),
    'customer_phone': val(r['customer_phone'], 14),
    'customer_address': val(r['customer_address']),
    'car': val([r['car_name'], r['car_type']].where((x) => '${x ?? ''}'.isNotEmpty).join(' · ')),
    'plate': val(r['plate_no']),
    'chassis': val(r['chassis_no']),
    'start_date': day(r['start_date']),
    'end_date': day(r['end_date']),
    'days': n == 0 ? val(null) : (text: days, bold: true),
    'agreement_date': day(r['agreement_date']),
    'rent': amount(numOf(r['rent_amount'])),
    'deposit': amount(depositTotal(r)),
    'rental_no': val(r['rental_no'], 8),
  };
}

/// The wording to print: the company's own for this language, else the standard.
Map agreementWording(String lang, Map? own) {
  final t = own?[lang];
  return t is Map && '${t['title'] ?? ''}'.trim().isNotEmpty ? t : defaultAgreement[lang]!;
}

Future<Uint8List> rentalAgreementPdf(Map r, Session s, String lang, {Map? own}) async {
  pw.ThemeData? theme;
  try {
    Future<pw.Font> font(Future<pw.Font> f) => f.timeout(const Duration(seconds: 6));
    theme = pw.ThemeData.withFont(
      base: await font(PdfGoogleFonts.notoSerifRegular()),
      bold: await font(PdfGoogleFonts.notoSerifBold()),
      // A renter's or a car's name may be in Chinese.
      fontFallback: [if (RegExp(r'[\u4e00-\u9fff]').hasMatch('$r $own')) await font(PdfGoogleFonts.notoSansSCRegular())],
    );
  } catch (_) {}
  // Plain quotes and dashes: the PDF's built-in font, used when the fonts
  // can't be downloaded, has no curly ones.
  String say(String x) => x.replaceAll('’', "'").replaceAll(RegExp('[“”]'), '"').replaceAll(RegExp('[–—]'), '-');

  final w = _words[lang]!;
  final values = agreementValues(r, s.shop, lang);
  final tpl = agreementWording(lang, own);
  final logoBytes = dataUrlBytes(s.shop?.logoUrl);
  final logo = logoBytes != null && logoBytes.isNotEmpty ? pw.MemoryImage(logoBytes) : null;
  final bold = pw.TextStyle(fontWeight: pw.FontWeight.bold);

  pw.Widget rich(List<Seg> segs, {double size = 9.6, bool strong = false}) => pw.RichText(
        text: pw.TextSpan(
          style: pw.TextStyle(fontSize: size, lineSpacing: 1.2, fontWeight: strong ? pw.FontWeight.bold : null),
          children: [for (final g in segs) pw.TextSpan(text: say(g.text), style: g.bold ? bold : null)],
        ),
      );

  // Paragraphs, "- " bullets and "1. " numbered lists.
  List<pw.Widget> blocks(Object? text) {
    final out = <pw.Widget>[];
    var number = 0;
    for (final raw in '${text ?? ''}'.split('\n')) {
      final line = raw.trim();
      if (line.isEmpty) {
        number = 0;
        continue;
      }
      final bullet = RegExp(r'^[-•*]\s+(.*)$').firstMatch(line);
      final item = bullet == null ? RegExp(r'^\d+[.)]\s+(.*)$').firstMatch(line) : null;
      number = item == null ? 0 : number + 1;
      final body = (bullet ?? item)?[1];
      out.add(pw.Padding(
        padding: const pw.EdgeInsets.only(bottom: 2.5),
        child: body == null
            ? rich(fillSegs(line, values))
            : pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
                pw.SizedBox(width: 14),
                pw.SizedBox(width: 16, child: pw.Text(item != null ? '$number.' : '-', style: const pw.TextStyle(fontSize: 9.6))),
                pw.Expanded(child: rich(fillSegs(body, values))),
              ]),
      ));
    }
    return out;
  }

  // "Label: value", or a line to write on.
  pw.Widget blank(String label, [Object? value]) {
    final v = '${value ?? ''}'.trim();
    return pw.Padding(
      padding: const pw.EdgeInsets.only(top: 9),
      child: pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.end, children: [
        pw.Text(say('$label: '), style: const pw.TextStyle(fontSize: 10)),
        pw.Expanded(
          child: v.isEmpty
              ? pw.Container(
                  height: 10, decoration: const pw.BoxDecoration(border: pw.Border(bottom: pw.BorderSide(width: 0.6))))
              : pw.Text(say(v), style: pw.TextStyle(fontSize: 10, fontWeight: pw.FontWeight.bold)),
        ),
      ]),
    );
  }

  final shop = s.shop;
  final address = publicAddress(shop);
  const small = pw.TextStyle(fontSize: 10);
  final doc = pw.Document(title: '${r['rental_no']}', author: shop?.name ?? 'Higoverse', theme: theme);
  doc.addPage(pw.MultiPage(
    pageFormat: PdfPageFormat.a4,
    margin: const pw.EdgeInsets.fromLTRB(52, 34, 52, 30),
    crossAxisAlignment: pw.CrossAxisAlignment.stretch,
    build: (_) => [
      pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
        if (logo != null) pw.Container(width: 58, height: 58, margin: const pw.EdgeInsets.only(right: 12), child: pw.Image(logo)),
        pw.Expanded(
          child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
            pw.Text(say(shop?.name ?? ''), style: pw.TextStyle(fontSize: 13, fontWeight: pw.FontWeight.bold)),
            if ((shop?.tin ?? '').isNotEmpty) pw.Text('TIN: ${shop!.tin}', style: small),
            if ((shop?.phone ?? '').isNotEmpty) pw.Text(say('${w['tel']}: ${shop!.phone}'), style: small),
            if (address.isNotEmpty) pw.Text(say('${w['addr']}: $address'), style: small),
          ]),
        ),
        pw.Text('${r['rental_no'] ?? ''}', style: const pw.TextStyle(fontSize: 9.5, color: PdfColors.grey700)),
      ]),
      pw.SizedBox(height: 10),
      rich(fillSegs('${tpl['title']}', values), size: 12.5, strong: true),
      pw.SizedBox(height: 6),
      ...blocks(tpl['intro']),
      for (final a in (tpl['articles'] as List? ?? const []).whereType<Map>()) ...[
        if ('${a['title'] ?? ''}'.trim().isNotEmpty)
          pw.Padding(
            padding: const pw.EdgeInsets.only(top: 5, bottom: 2),
            child: rich(fillSegs('${a['title']}', values), size: 10, strong: true),
          ),
        ...blocks(a['body']),
      ],
      pw.SizedBox(height: 4),
      ...blocks(tpl['closing']),
      pw.SizedBox(height: 8),
      pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
        pw.Expanded(
          child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
            pw.Text(say(w['lessor']!), style: pw.TextStyle(fontSize: 10.5, fontWeight: pw.FontWeight.bold)),
            pw.Text(say(shop?.name ?? ''), style: const pw.TextStyle(fontSize: 10.5)),
            blank(w['name']!),
            blank(w['stamp']!),
            blank(w['date']!),
            // The signed code only the Higoverse app can check (core/doc_code.py).
            if ('${r['doc_code'] ?? ''}'.isNotEmpty) ...[
              pw.SizedBox(height: 8),
              pw.Row(children: [
                pw.BarcodeWidget(barcode: pw.Barcode.qrCode(), data: '${r['doc_code']}', width: 52, height: 52, drawText: false),
                pw.SizedBox(width: 6),
                pw.Expanded(child: pw.Text(say(w['qr']!), style: const pw.TextStyle(fontSize: 7, color: PdfColors.grey700))),
              ]),
            ],
          ]),
        ),
        pw.SizedBox(width: 36),
        pw.Expanded(
          child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
            pw.Text(say(w['renter']!), style: pw.TextStyle(fontSize: 10.5, fontWeight: pw.FontWeight.bold)),
            pw.Text(say('${r['customer'] ?? ''}'), style: const pw.TextStyle(fontSize: 10.5)),
            blank(w['id']!, r['customer_id_no']),
            blank(w['tel']!, r['customer_phone']),
            blank(w['addr']!, r['customer_address']),
            blank(w['sign']!),
            blank(w['date']!),
          ]),
        ),
      ]),
    ],
  ));
  return doc.save();
}
