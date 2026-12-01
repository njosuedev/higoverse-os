import 'package:flutter_test/flutter_test.dart';
import 'package:higoverse_inventory_mobile/src/activity_log.dart';

void main() {
  test('screens are named like the website pages', () {
    expect(ActivityLog.pathOf('ExpensesScreen'), '/expenses');
    expect(ActivityLog.pathOf('_MemberActivityScreen'), '/member-activity');
    expect(ActivityLog.pathOf('ItemScreen'), '/item');
    expect(ActivityLog.pathOf('Screen'), isNull);
  });

  test('nothing is recorded without a signed-in company account', () async {
    // No session: calls are ignored and nothing is sent.
    ActivityLog.instance.page('/sales');
    ActivityLog.instance.printed('x.pdf');
    await ActivityLog.instance.flush();
  });
}
