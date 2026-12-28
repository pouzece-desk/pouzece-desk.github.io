// Delivery times: carriers are compared only within one delivery time, each time and price
// comes with the carrier's own wording, and a carrier that does not offer a time on the
// visitor's route says so with the document that limits it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CARRIERS, SOURCES } from "../data/carriers.js";
import { quoteAll, validateQuoteInput, TIMINGS, ROUTES, ROUTE_TIMINGS } from "../js/pricing.js";
import { quoteParcel } from "../js/quote-service.js";

/**
 * Tests of the delivery-time comparison on the real price lists in data/carriers.json.
 */
class DeliveryTimesTest {
  /**
   * Price a parcel and index its lines by carrier.
   *
   * :param input: The request.
   * :return: {result, by} where by maps a carrier id to its line.
   */
  static quote(input) {
    const result = quoteAll(CARRIERS, input);
    assert.ok(result.ok, result.reason);
    return { result, by: Object.fromEntries(result.lines.map((line) => [line.carrierId, line])) };
  }

  /** Every service names a delivery time, and every promise quotes a document the desk lists. */
  static testEveryServiceHasATimeFromADocument() {
    for (const carrier of CARRIERS) {
      for (const service of carrier.services) {
        assert.ok(TIMINGS.includes(service.timing), `${carrier.id}.${service.id} has no delivery time`);
        assert.ok(service.delivery && service.delivery.promise_en && service.delivery.quote, `${carrier.id}.${service.id} has no quoted promise`);
        assert.ok(SOURCES[service.delivery.source], `${carrier.id}.${service.id} quotes an unknown document`);
        for (const key of Object.keys(service.delivery).filter((name) => name.endsWith("_quote"))) {
          assert.ok(SOURCES[service.delivery[`${key.slice(0, -"_quote".length)}_source`]], `${carrier.id}.${service.id}.${key} has no document`);
        }
      }
    }
  }

  /** Every priced line of a result has the delivery time the visitor chose: the times never mix. */
  static testOneResultHasOneDeliveryTime() {
    for (const timing of TIMINGS) {
      for (const route of ROUTE_TIMINGS.includes(timing) ? ROUTES : [undefined]) {
        for (const codRsd of [0, 4500]) {
          const { result } = DeliveryTimesTest.quote({ weightKg: 1.2, codRsd, destination: "address", timing, route });
          for (const line of result.lines.filter((item) => item.status === "priced")) {
            assert.equal(line.delivery.timing, timing, `${line.carrierId} is ranked under ${timing} with ${line.delivery.timing}`);
            assert.ok(line.delivery.promise && line.delivery.quote && line.delivery.source, `${line.carrierId} has no quoted delivery time`);
          }
          const totals = result.lines.filter((item) => item.status === "priced").map((item) => item.totalPara);
          assert.deepEqual(totals, [...totals].sort((a, b) => a - b), "cheapest first within the delivery time");
        }
      }
    }
  }

  /** Same day within Belgrade, 1.2 kg, 4,500 RSD: totals worked out by hand from the price lists. */
  static testSameDayWithinBelgrade() {
    const { by, result } = DeliveryTimesTest.quote({ weightKg: 1.2, codRsd: 4500, destination: "address", timing: "same_day", route: "same_belgrade" });
    // D Express "dan za dan" 0,51-2 kg 900 + cash on delivery 1.5%, at least 180.
    assert.equal(by.d_express.totalPara, (900 + 180) * 100);
    assert.equal(by.d_express.serviceId, "same_day_address");
    // Pošta "Данас за данас" 1-2 kg 1.050 + 67 + payout 50 (up to 5,000 RSD).
    assert.equal(by.post_express.totalPara, (1050 + 67 + 50) * 100);
    assert.equal(result.cheapestId, "d_express");
    // BEX publishes a same-day courier price, but not whether it takes cash on delivery.
    assert.equal(by.bex.status, "no_public_data");
    assert.match(by.bex.reason, /does not publish whether cash on delivery works/);
    assert.equal(by.aks.status, "no_public_data");
    assert.equal(by.city_express.status, "no_public_data");
  }

  /** Prepaid same day: BEX prices its same-day courier as the weight price plus tariff r.b. 29. */
  static testBexSameDayPrepaid() {
    const { by } = DeliveryTimesTest.quote({ weightKg: 1.2, codRsd: 0, destination: "address", timing: "same_day", route: "same_other" });
    assert.equal(by.bex.totalPara, (660 + 1728) * 100);
    assert.deepEqual(by.bex.sources.map((source) => source.what), ["shipping", "delivery_time_price", "delivery_time_fee"]);
    assert.equal(by.bex.sources[1].source, "bex_cenovnik_html");
    assert.equal(by.d_express.status, "not_on_route");
  }

  /** Between two towns, D Express's same day is not on the route, with the line of its price list that limits it. */
  static testNotOnTheRouteQuotesTheLimit() {
    const { by } = DeliveryTimesTest.quote({ weightKg: 1.2, codRsd: 4500, destination: "address", timing: "same_day", route: "between" });
    assert.equal(by.d_express.status, "not_on_route");
    assert.equal(by.d_express.reason, "Same day delivery only within Belgrade or within Novi Sad, not between two towns.");
    assert.deepEqual(by.d_express.sources.map((source) => [source.what, source.source]), [["route", "dexpress_ups"]]);
    assert.match(by.d_express.sources[0].quote, /dostupna u gradovima Beograd i Novi Sad/);
    const presented = quoteParcel({ weightKg: 1.2, codRsd: 4500, destination: "address", timing: "same_day", route: "between" });
    const line = presented.results.find((item) => item.carrierId === "d_express");
    assert.equal(line.sources[0].url, SOURCES.dexpress_ups.url);
    assert.equal(by.post_express.status, "priced");
  }

  /** By a set hour: Pošta's "Данас за одмах" is 1.300 in Belgrade and 1.200 in other towns, up to 15 kg, inside one town. */
  static testByASetHour() {
    const price = (route, weightKg = 2) => DeliveryTimesTest.quote({ weightKg, codRsd: 0, destination: "address", timing: "same_day_hours", route }).by.post_express;
    assert.equal(price("same_belgrade").totalPara, 1300 * 100);
    assert.equal(price("same_novi_sad").totalPara, 1200 * 100);
    assert.equal(price("same_other").totalPara, 1200 * 100);
    assert.equal(price("between").status, "not_on_route");
    assert.equal(price("same_belgrade", 16).status, "not_allowed");
    assert.match(price("same_belgrade").delivery.quote, /до 16,00 часова/);
  }

  /** At an agreed time: AKS and BEX add their published fee to the next-day weight price. */
  static testAtAnAgreedTime() {
    const { by } = DeliveryTimesTest.quote({ weightKg: 1.2, codRsd: 4500, destination: "address", timing: "scheduled" });
    // AKS 1-2 kg 600 + 1.500 + 0.2% of 4,500 (9) + payout 1.5%, at least 202.
    assert.equal(by.aks.totalPara, (600 + 1500 + 9 + 202) * 100);
    // BEX 1-2 kg 660 + r.b. 29 1.728 + 1.5% at least 180.
    assert.equal(by.bex.totalPara, (660 + 1728 + 180) * 100);
    assert.ok(by.aks.sources.some((source) => source.what === "delivery_time_fee" && /zakazano vreme/.test(source.quote)));
    for (const id of ["post_express", "d_express", "city_express"]) {
      assert.equal(by[id].status, "no_public_data", id);
    }
  }

  /** Within 5 working days: Pošta's cash-on-delivery parcel, whose weight price covers the collection. */
  static testWithinFiveWorkingDays() {
    const small = DeliveryTimesTest.quote({ weightKg: 1.2, codRsd: 4500, destination: "address", timing: "standard" }).by.post_express;
    // Откупни пакет up to 2 kg 452 + declared value up to 6,500 RSD 65 + payout 50; no 67 RSD fee.
    assert.equal(small.totalPara, (452 + 65 + 50) * 100);
    assert.match(small.codFeeRule, /^declared-value fee/);
    // The amount may not exceed the declared value: the line says so in the post's words.
    assert.ok(small.sources.some((item) => item.what === "cod_limit" && item.quote.startsWith("Откупни износ не може бити већи од означене вредности")));
    const heavy = DeliveryTimesTest.quote({ weightKg: 12, codRsd: 8000, destination: "address", timing: "standard" }).by.post_express;
    // 10-15 kg 782 + 1% of 8,000 + payout 1% of 8,000.
    assert.equal(heavy.totalPara, (782 + 80 + 80) * 100);
    // Each weight's price links to the document its row is in: up to 15 kg the universal-service
    // price list, from 15 kg the Post Express list the row and the rate over 20 kg are quoted from.
    const shippingSource = (kg) => DeliveryTimesTest.quote({ weightKg: kg, codRsd: 8000, destination: "address", timing: "standard" }).by.post_express.sources.find((item) => item.what === "shipping").source;
    assert.deepEqual([1.2, 18, 25].map(shippingSource), ["posta_jp_ups3", "posta_pe_ups3", "posta_pe_ups3"]);
    const over = DeliveryTimesTest.quote({ weightKg: 25, codRsd: 8000, destination: "address", timing: "standard" }).by.post_express.sources.find((item) => item.what === "shipping");
    assert.ok(over.quote.startsWith("882,00 преко 20 до 31,5 kg за сваки kg"));
    const prepaid = DeliveryTimesTest.quote({ weightKg: 1.2, codRsd: 0, destination: "address", timing: "standard" }).by.post_express;
    assert.equal(prepaid.status, "not_allowed");
    assert.match(prepaid.reason, /cash-on-delivery parcel \(Откупни пакет\)/);
  }

  /** The request: the time defaults to next day, same day needs a route, and only next day goes to a locker or post office. */
  static testRequestRules() {
    const base = { weightKg: 1.2, codRsd: 4500, destination: "address" };
    const ok = validateQuoteInput(base);
    assert.deepEqual([ok.value.timing, ok.value.route], ["next_day", null]);
    assert.equal(validateQuoteInput({ ...base, timing: "tomorrow" }).field, "timing");
    assert.equal(validateQuoteInput({ ...base, timing: "same_day" }).field, "route");
    assert.equal(validateQuoteInput({ ...base, timing: "same_day_hours", route: "nowhere" }).field, "route");
    assert.equal(validateQuoteInput({ ...base, destination: "parcel_locker", timing: "same_day", route: "same_belgrade" }).field, "destination");
    assert.equal(validateQuoteInput({ ...base, destination: "post_office", timing: "standard" }).field, "destination");
    // A route given for a time that does not depend on it is not kept, so the same parcel records at the same price.
    assert.equal(validateQuoteInput({ ...base, timing: "scheduled", route: "between" }).value.route, null);
    assert.equal(validateQuoteInput({ ...base, route: "between" }).value.route, null);
    // An unknown route is refused for any time, so a typo is not silently dropped.
    assert.equal(validateQuoteInput({ ...base, route: "nowhere" }).field, "route");
  }

  /** The next-day comparison is the one the desk had before: same totals, now with each carrier's delivery time. */
  static testNextDayIsUnchanged() {
    const { by } = DeliveryTimesTest.quote({ weightKg: 1.2, codRsd: 4500, destination: "address" });
    assert.deepEqual(Object.fromEntries(Object.entries(by).map(([id, line]) => [id, line.totalPara])),
      { post_express: 61700, d_express: 78000, aks: 81100, bex: 84000, city_express: 93100 });
    assert.match(by.city_express.delivery.conditions.find((item) => item.what === "caveat").quote, /ne može garantovati/);
  }
}

test("every service has a delivery time quoted from a listed document", DeliveryTimesTest.testEveryServiceHasATimeFromADocument);
test("one result has one delivery time, cheapest first", DeliveryTimesTest.testOneResultHasOneDeliveryTime);
test("same day within Belgrade: totals by hand, and what is not published", DeliveryTimesTest.testSameDayWithinBelgrade);
test("BEX same day prepaid: weight price plus tariff r.b. 29", DeliveryTimesTest.testBexSameDayPrepaid);
test("a time not offered on the route says so with the limiting document", DeliveryTimesTest.testNotOnTheRouteQuotesTheLimit);
test("by a set hour: Pošta's Данас за одмах by town and weight", DeliveryTimesTest.testByASetHour);
test("at an agreed time: AKS and BEX add their fee to the weight price", DeliveryTimesTest.testAtAnAgreedTime);
test("within 5 working days: Pošta's cash-on-delivery parcel", DeliveryTimesTest.testWithinFiveWorkingDays);
test("request rules for delivery time, route and destination", DeliveryTimesTest.testRequestRules);
test("the next-day comparison keeps its totals", DeliveryTimesTest.testNextDayIsUnchanged);
