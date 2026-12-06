// Email Worker: 공용 주소로 들어온 메일을 모든 팀원에게 전달한다.
// 받을 주소 목록은 저장소에 두지 않고 secret 으로 넣는다 (쉼표로 구분).
//   npx wrangler secret put FANOUT_TO -c mail-fanout/wrangler.jsonc
// 목록의 주소는 모두 Email Routing 의 "Destination addresses" 에서 Verified 상태여야 한다.

export default {
  async email(message, env) {
    const targets = (env.FANOUT_TO || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (targets.length === 0) {
      message.setReject("No recipients configured");
      return;
    }

    // 한 명에게 실패해도 (예: 아직 인증 안 된 주소) 나머지는 계속 받도록 한 명씩 보낸다.
    let delivered = 0;
    for (const to of targets) {
      try {
        await message.forward(to);
        delivered++;
      } catch (err) {
        console.error(`forward to ${to} failed: ${err}`);
      }
    }

    console.log(`fan-out from ${message.from}: ${delivered}/${targets.length} delivered`);
    if (delivered === 0) message.setReject("Delivery failed");
  },
};
