class PublicAppConfig {
  final String appName;
  final String tagline;
  final String supportPhone;
  final String supportWhatsapp;
  final String supportEmail;
  final String officeAddress;
  final String driverOnboardingMessage;
  final bool addonEnabled;
  final String addonFeeType;
  final double addonFeeValue;
  final double noShowPenaltyPercent;
  final int rebookWindowHours;
  final int checkinMinutesBefore;
  final int maxBaggageKg;
  final String defaultTicketTerms;
  final String paymentFlowMode;
  final String paymentReceiverPhone;
  final String paymentReceiverName;
  final Map<String, String> paymentUssdTemplates;
  final List<String> enabledPaymentProviders;
  final bool whatsappOtpEnabled;
  final String whatsappSenderPhone;
  final String whatsappMode;
  final bool emailOtpEnabled;
  final bool smsOtpEnabled;
  final bool registrationOtpRequired;

  PublicAppConfig({
    required this.appName,
    required this.tagline,
    required this.supportPhone,
    required this.supportWhatsapp,
    required this.supportEmail,
    required this.officeAddress,
    required this.driverOnboardingMessage,
    required this.addonEnabled,
    required this.addonFeeType,
    required this.addonFeeValue,
    required this.noShowPenaltyPercent,
    required this.rebookWindowHours,
    required this.checkinMinutesBefore,
    required this.maxBaggageKg,
    required this.defaultTicketTerms,
    required this.paymentFlowMode,
    required this.paymentReceiverPhone,
    required this.paymentReceiverName,
    required this.paymentUssdTemplates,
    required this.enabledPaymentProviders,
    this.whatsappOtpEnabled = true,
    this.whatsappSenderPhone = '+252619232487',
    this.whatsappMode = 'admin_queue',
    this.emailOtpEnabled = true,
    this.smsOtpEnabled = true,
    this.registrationOtpRequired = true,
  });

  String previewUssdCode(String provider, double amountUsd) {
    final tmpl = paymentUssdTemplates[provider] ??
        paymentUssdTemplates['EVC_PLUS'] ??
        '*712*{phone}*{amount}#';
    final phone = paymentReceiverPhone
        .replaceFirst(RegExp(r'^\+?252'), '')
        .replaceFirst(RegExp(r'^0'), '');
    final isWhole = amountUsd == amountUsd.roundToDouble();
    final amt = isWhole ? amountUsd.toInt().toString() : amountUsd.toStringAsFixed(2);
    return tmpl.replaceAll('{phone}', phone).replaceAll('{amount}', amt);
  }

  factory PublicAppConfig.fromJson(Map<String, dynamic> j) {
    final rb = (j['rebooking'] as Map<String, dynamic>?) ?? {};
    final bk = (j['booking'] as Map<String, dynamic>?) ?? {};
    final rawTemplates = (j['paymentUssdTemplates'] as Map<String, dynamic>?) ?? {};
    return PublicAppConfig(
      appName: (j['appName'] ?? 'CAFAAS').toString(),
      tagline: (j['tagline'] ?? '').toString(),
      supportPhone: (j['supportPhone'] ?? '+252619232487').toString(),
      supportWhatsapp: (j['supportWhatsapp'] ?? '+252619232487').toString(),
      supportEmail: (j['supportEmail'] ?? 'support@cafaas.so').toString(),
      officeAddress: (j['officeAddress'] ?? '').toString(),
      driverOnboardingMessage: (j['driverOnboardingMessage'] ?? '').toString(),
      addonEnabled: rb['addonEnabled'] == true,
      addonFeeType: (rb['addonFeeType'] ?? 'fixed').toString(),
      addonFeeValue: _toDouble(rb['addonFeeValue'], 2),
      noShowPenaltyPercent: _toDouble(rb['noShowPenaltyPercent'], 20),
      rebookWindowHours: _toInt(rb['rebookWindowHours'], 48),
      checkinMinutesBefore: _toInt(bk['checkinMinutesBefore'], 45),
      maxBaggageKg: _toInt(bk['maxBaggageKg'], 20),
      defaultTicketTerms: (j['defaultTicketTerms'] ?? '').toString(),
      paymentFlowMode: (j['paymentFlowMode'] ?? 'ussd_direct').toString(),
      paymentReceiverPhone: (j['paymentReceiverPhone'] ?? '619232487').toString(),
      paymentReceiverName: (j['paymentReceiverName'] ?? 'CAFAAS').toString(),
      paymentUssdTemplates: rawTemplates.isNotEmpty
          ? rawTemplates.map((k, v) => MapEntry(k, v.toString()))
          : const {
              'EVC_PLUS': '*712*{phone}*{amount}#',
              'SOMNET': '*812*{phone}*{amount}#',
              'ZAAD': '*880*{phone}*{amount}#',
              'SAHAL': '*883*{phone}*{amount}#',
              'EDAHAB': '*110*{phone}*{amount}#',
            },
      enabledPaymentProviders: ((j['enabledPaymentProviders'] as List?) ?? [])
          .map((e) => e.toString())
          .toList(),
      whatsappOtpEnabled: j['whatsappOtpEnabled'] != false,
      whatsappSenderPhone: (j['whatsappSenderPhone'] ?? '+252619232487').toString(),
      whatsappMode: (j['whatsappMode'] ?? 'admin_queue').toString(),
      emailOtpEnabled: j['emailOtpEnabled'] != false,
      smsOtpEnabled: j['smsOtpEnabled'] != false,
      registrationOtpRequired: j['registrationOtpRequired'] != false,
    );
  }

  Map<String, dynamic> toJson() => {
        'appName': appName,
        'tagline': tagline,
        'supportPhone': supportPhone,
        'supportWhatsapp': supportWhatsapp,
        'supportEmail': supportEmail,
        'officeAddress': officeAddress,
        'driverOnboardingMessage': driverOnboardingMessage,
        'rebooking': {
          'addonEnabled': addonEnabled,
          'addonFeeType': addonFeeType,
          'addonFeeValue': addonFeeValue,
          'noShowPenaltyPercent': noShowPenaltyPercent,
          'rebookWindowHours': rebookWindowHours,
        },
        'booking': {
          'checkinMinutesBefore': checkinMinutesBefore,
          'maxBaggageKg': maxBaggageKg,
        },
        'defaultTicketTerms': defaultTicketTerms,
        'paymentFlowMode': paymentFlowMode,
        'paymentReceiverPhone': paymentReceiverPhone,
        'paymentReceiverName': paymentReceiverName,
        'paymentUssdTemplates': paymentUssdTemplates,
        'enabledPaymentProviders': enabledPaymentProviders,
        'whatsappOtpEnabled': whatsappOtpEnabled,
        'whatsappSenderPhone': whatsappSenderPhone,
        'whatsappMode': whatsappMode,
        'emailOtpEnabled': emailOtpEnabled,
        'smsOtpEnabled': smsOtpEnabled,
        'registrationOtpRequired': registrationOtpRequired,
      };
}

class WhatsappOutboxItem {
  final String id;
  final String toPhone;
  final String fromPhone;
  final String? recipientName;
  final String purpose;
  final String message;
  final String? otpMasked;
  final String status;
  final String deliveryMode;
  final String? waLink;
  final String? expiresAt;
  final String createdAt;

  WhatsappOutboxItem({
    required this.id,
    required this.toPhone,
    required this.fromPhone,
    this.recipientName,
    required this.purpose,
    required this.message,
    this.otpMasked,
    required this.status,
    required this.deliveryMode,
    this.waLink,
    this.expiresAt,
    required this.createdAt,
  });

  factory WhatsappOutboxItem.fromJson(Map<String, dynamic> j) => WhatsappOutboxItem(
        id: (j['id'] ?? '').toString(),
        toPhone: (j['to_phone'] ?? '').toString(),
        fromPhone: (j['from_phone'] ?? '+252619232487').toString(),
        recipientName: j['recipient_name']?.toString(),
        purpose: (j['purpose'] ?? 'login').toString(),
        message: (j['message'] ?? '').toString(),
        otpMasked: j['otp_masked']?.toString(),
        status: (j['status'] ?? 'PENDING').toString(),
        deliveryMode: (j['delivery_mode'] ?? 'admin_queue').toString(),
        waLink: j['wa_link']?.toString(),
        expiresAt: j['expires_at']?.toString(),
        createdAt: (j['created_at'] ?? '').toString(),
      );
}

class PaymentLaunchResult {
  final String? paymentId;
  final String flowMode; // ussd_direct | waafipay_push | sandbox
  final String? ussdCode;
  final String? dialUri;
  final String receiverPhone;
  final String receiverName;
  final double amountUsd;
  final String instructionsSo;
  final bool confirmed;

  PaymentLaunchResult({
    this.paymentId,
    required this.flowMode,
    this.ussdCode,
    this.dialUri,
    required this.receiverPhone,
    required this.receiverName,
    required this.amountUsd,
    required this.instructionsSo,
    required this.confirmed,
  });

  factory PaymentLaunchResult.fromJson(Map<String, dynamic> wrap) {
    final p = (wrap['payment'] as Map<String, dynamic>?) ?? {};
    final l = (wrap['launch'] as Map<String, dynamic>?) ?? {};
    return PaymentLaunchResult(
      paymentId: p['id']?.toString(),
      flowMode: (l['flowMode'] ?? 'ussd_direct').toString(),
      ussdCode: (l['ussdCode'] ?? p['ussd_code'])?.toString(),
      dialUri: (l['dialUri'] ?? p['dial_uri'])?.toString(),
      receiverPhone: (l['receiverPhone'] ?? '619232487').toString(),
      receiverName: (l['receiverName'] ?? 'CAFAAS').toString(),
      amountUsd: _toDouble(l['amountUsd'] ?? p['amount_usd'], 0),
      instructionsSo: (l['instructionsSo'] ?? '').toString(),
      confirmed: p['status'] == 'SUCCEEDED' || wrap['ticketStatus'] == 'CONFIRMED',
    );
  }
}

class BookingResponse {
  final TicketItem ticket;
  final PaymentLaunchResult? payment;
  BookingResponse({required this.ticket, this.payment});
}

class ServerCheckResult {
  final bool ok;
  final bool isHtmlChallenge;
  final String? service;
  final String message;
  final int statusCode;

  const ServerCheckResult({
    required this.ok,
    required this.message,
    this.isHtmlChallenge = false,
    this.service,
    this.statusCode = 0,
  });
}

class UserProfile {
  final String id;
  final String phone;
  final String fullName;
  final String? email;
  final String language;
  final String role;
  final double creditBalance;
  final Map<String, dynamic>? driverProfile;

  UserProfile({
    required this.id,
    required this.phone,
    required this.fullName,
    this.email,
    this.language = 'so',
    required this.role,
    required this.creditBalance,
    this.driverProfile,
  });

  factory UserProfile.fromJson(Map<String, dynamic> j) => UserProfile(
        id: (j['id'] ?? '').toString(),
        phone: (j['phone'] ?? '').toString(),
        fullName: (j['fullName'] ?? j['full_name'] ?? '').toString(),
        email: j['email']?.toString().trim().isNotEmpty == true ? j['email'].toString().trim() : null,
        language: (j['language'] ?? 'so').toString(),
        role: (j['role'] ?? 'passenger').toString(),
        creditBalance: _toDouble(j['creditBalance'] ?? j['credit_balance'], 0),
        driverProfile: j['driverProfile'] is Map<String, dynamic>
            ? j['driverProfile'] as Map<String, dynamic>
            : null,
      );
}

class RouteItem {
  final String id;
  final String originCity;
  final String destinationCity;
  final String pickupPoint;
  final String dropoffPoint;
  final double minPriceUsd;
  final double maxPriceUsd;
  final int estDurationMin;

  RouteItem({
    required this.id,
    required this.originCity,
    required this.destinationCity,
    required this.pickupPoint,
    required this.dropoffPoint,
    required this.minPriceUsd,
    required this.maxPriceUsd,
    required this.estDurationMin,
  });

  factory RouteItem.fromJson(Map<String, dynamic> j) => RouteItem(
        id: (j['id'] ?? '').toString(),
        originCity: (j['origin_city'] ?? '').toString(),
        destinationCity: (j['destination_city'] ?? '').toString(),
        pickupPoint: (j['pickup_point'] ?? '').toString(),
        dropoffPoint: (j['dropoff_point'] ?? '').toString(),
        minPriceUsd: _toDouble(j['min_price_usd'], 1),
        maxPriceUsd: _toDouble(j['max_price_usd'], 500),
        estDurationMin: _toInt(j['est_duration_min'], 180),
      );
}

class SeatInfo {
  final int seatNumber;
  final String status; // available | locked | booked

  SeatInfo({required this.seatNumber, required this.status});

  factory SeatInfo.fromJson(Map<String, dynamic> j) => SeatInfo(
        seatNumber: _toInt(j['seatNumber'], 1),
        status: (j['status'] ?? 'available').toString(),
      );
}

class TripItem {
  final String id;
  final String routeId;
  final String originCity;
  final String destinationCity;
  final String pickupPoint;
  final String dropoffPoint;
  final String pickupDetails;
  final String departureAt;
  final String arrivalEstAt;
  final double priceUsd;
  final String termsText;
  final String status;
  final int delayMinutes;
  final String driverName;
  final String driverPhone;
  final double driverRating;
  final int driverTotalTrips;
  final String plateNumber;
  final String vehicleType;
  final String makeModel;
  final String color;
  final int totalSeats;
  final int availableSeats;
  final List<String> features;
  final double rebookingAddonFeeUsd;
  final double noShowPenaltyPercent;
  final int checkinMinutesBefore;
  final List<SeatInfo> seats;

  TripItem({
    required this.id,
    required this.routeId,
    required this.originCity,
    required this.destinationCity,
    required this.pickupPoint,
    required this.dropoffPoint,
    required this.pickupDetails,
    required this.departureAt,
    required this.arrivalEstAt,
    required this.priceUsd,
    required this.termsText,
    required this.status,
    required this.delayMinutes,
    required this.driverName,
    required this.driverPhone,
    required this.driverRating,
    required this.driverTotalTrips,
    required this.plateNumber,
    required this.vehicleType,
    required this.makeModel,
    required this.color,
    required this.totalSeats,
    required this.availableSeats,
    required this.features,
    required this.rebookingAddonFeeUsd,
    required this.noShowPenaltyPercent,
    required this.checkinMinutesBefore,
    required this.seats,
  });

  factory TripItem.fromJson(Map<String, dynamic> j) => TripItem(
        id: (j['id'] ?? '').toString(),
        routeId: (j['route_id'] ?? '').toString(),
        originCity: (j['origin_city'] ?? '').toString(),
        destinationCity: (j['destination_city'] ?? '').toString(),
        pickupPoint: (j['pickup_point'] ?? '').toString(),
        dropoffPoint: (j['dropoff_point'] ?? '').toString(),
        pickupDetails: (j['pickup_details'] ?? '').toString(),
        departureAt: (j['departure_at'] ?? '').toString(),
        arrivalEstAt: (j['arrival_est_at'] ?? '').toString(),
        priceUsd: _toDouble(j['price_usd'], 0),
        termsText: (j['terms_text'] ?? '').toString(),
        status: (j['status'] ?? 'scheduled').toString(),
        delayMinutes: _toInt(j['delay_minutes'], 0),
        driverName: (j['driver_name'] ?? '').toString(),
        driverPhone: (j['driver_phone'] ?? '').toString(),
        driverRating: _toDouble(j['driver_rating'], 5),
        driverTotalTrips: _toInt(j['driver_total_trips'], 0),
        plateNumber: (j['plate_number'] ?? '').toString(),
        vehicleType: (j['vehicle_type'] ?? '').toString(),
        makeModel: (j['make_model'] ?? '').toString(),
        color: (j['color'] ?? '').toString(),
        totalSeats: _toInt(j['total_seats'], 14),
        availableSeats: _toInt(j['available_seats'], 0),
        features: ((j['features'] as List?) ?? []).map((e) => e.toString()).toList(),
        rebookingAddonFeeUsd: _toDouble(j['rebooking_addon_fee_usd'], 2),
        noShowPenaltyPercent: _toDouble(j['no_show_penalty_percent'], 20),
        checkinMinutesBefore: _toInt(j['checkin_minutes_before'], 45),
        seats: ((j['seats'] as List?) ?? [])
            .map((e) => SeatInfo.fromJson(e as Map<String, dynamic>))
            .toList(),
      );
}

class TicketItem {
  final String id;
  final String pnrCode;
  final String tripId;
  final String passengerName;
  final String passengerPhone;
  final int seatNumber;
  final double baseFareUsd;
  final bool rebookingAddonSelected;
  final double rebookingAddonFeeUsd;
  final double totalPriceUsd;
  final String status;
  final String qrToken;
  final String termsSnapshot;
  final String faultType;
  final double rebookCreditUsd;
  final double penaltyAppliedUsd;
  final double penaltyPercentUsed;
  final String? rebookExpiresAt;
  final String originCity;
  final String destinationCity;
  final String pickupPoint;
  final String departureAt;
  final String driverName;
  final String driverPhone;
  final String plateNumber;
  final String makeModel;

  TicketItem({
    required this.id,
    required this.pnrCode,
    required this.tripId,
    required this.passengerName,
    required this.passengerPhone,
    required this.seatNumber,
    required this.baseFareUsd,
    required this.rebookingAddonSelected,
    required this.rebookingAddonFeeUsd,
    required this.totalPriceUsd,
    required this.status,
    required this.qrToken,
    required this.termsSnapshot,
    required this.faultType,
    required this.rebookCreditUsd,
    required this.penaltyAppliedUsd,
    required this.penaltyPercentUsed,
    this.rebookExpiresAt,
    required this.originCity,
    required this.destinationCity,
    required this.pickupPoint,
    required this.departureAt,
    required this.driverName,
    required this.driverPhone,
    required this.plateNumber,
    required this.makeModel,
  });

  bool get canRebook =>
      status == 'CONFIRMED' || status == 'REBOOK_ELIGIBLE' || status == 'NO_SHOW';

  factory TicketItem.fromJson(Map<String, dynamic> j) => TicketItem(
        id: (j['id'] ?? '').toString(),
        pnrCode: (j['pnr_code'] ?? '').toString(),
        tripId: (j['trip_id'] ?? '').toString(),
        passengerName: (j['passenger_name'] ?? '').toString(),
        passengerPhone: (j['passenger_phone'] ?? '').toString(),
        seatNumber: _toInt(j['seat_number'], 1),
        baseFareUsd: _toDouble(j['base_fare_usd'], 0),
        rebookingAddonSelected: j['rebooking_addon_selected'] == 1 || j['rebooking_addon_selected'] == true,
        rebookingAddonFeeUsd: _toDouble(j['rebooking_addon_fee_usd'], 0),
        totalPriceUsd: _toDouble(j['total_price_usd'], 0),
        status: (j['status'] ?? '').toString(),
        qrToken: (j['qr_token'] ?? '').toString(),
        termsSnapshot: (j['terms_snapshot'] ?? '').toString(),
        faultType: (j['fault_type'] ?? 'none').toString(),
        rebookCreditUsd: _toDouble(j['rebook_credit_usd'], 0),
        penaltyAppliedUsd: _toDouble(j['penalty_applied_usd'], 0),
        penaltyPercentUsed: _toDouble(j['penalty_percent_used'], 0),
        rebookExpiresAt: j['rebook_expires_at']?.toString(),
        originCity: (j['origin_city'] ?? '').toString(),
        destinationCity: (j['destination_city'] ?? '').toString(),
        pickupPoint: (j['pickup_point'] ?? '').toString(),
        departureAt: (j['departure_at'] ?? '').toString(),
        driverName: (j['driver_name'] ?? '').toString(),
        driverPhone: (j['driver_phone'] ?? '').toString(),
        plateNumber: (j['plate_number'] ?? '').toString(),
        makeModel: (j['make_model'] ?? '').toString(),
      );
}

class RebookQuote {
  final bool eligible;
  final String reason;
  final bool addonSelected;
  final double originalFareUsd;
  final double penaltyPercent;
  final double penaltyUsd;
  final double creditUsd;
  final double? newTripPriceUsd;
  final double? amountDueUsd;
  final double? excessCreditUsd;
  final String messageSo;

  RebookQuote({
    required this.eligible,
    required this.reason,
    required this.addonSelected,
    required this.originalFareUsd,
    required this.penaltyPercent,
    required this.penaltyUsd,
    required this.creditUsd,
    this.newTripPriceUsd,
    this.amountDueUsd,
    this.excessCreditUsd,
    required this.messageSo,
  });

  factory RebookQuote.fromJson(Map<String, dynamic> j) => RebookQuote(
        eligible: j['eligible'] == true,
        reason: (j['reason'] ?? '').toString(),
        addonSelected: j['addonSelected'] == true,
        originalFareUsd: _toDouble(j['originalFareUsd'], 0),
        penaltyPercent: _toDouble(j['penaltyPercent'], 0),
        penaltyUsd: _toDouble(j['penaltyUsd'], 0),
        creditUsd: _toDouble(j['creditUsd'], 0),
        newTripPriceUsd: j['newTripPriceUsd'] != null ? _toDouble(j['newTripPriceUsd'], 0) : null,
        amountDueUsd: j['amountDueUsd'] != null ? _toDouble(j['amountDueUsd'], 0) : null,
        excessCreditUsd: j['excessCreditUsd'] != null ? _toDouble(j['excessCreditUsd'], 0) : null,
        messageSo: (j['messageSo'] ?? '').toString(),
      );
}

double _toDouble(dynamic v, double fallback) {
  if (v is num) return v.toDouble();
  return double.tryParse(v?.toString() ?? '') ?? fallback;
}

int _toInt(dynamic v, int fallback) {
  if (v is int) return v;
  if (v is num) return v.toInt();
  return int.tryParse(v?.toString() ?? '') ?? fallback;
}
