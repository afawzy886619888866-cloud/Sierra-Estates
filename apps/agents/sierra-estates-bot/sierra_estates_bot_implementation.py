"""
Sierra Blue AI Real Estate Bot - Complete Implementation
Version: 2026
Purpose: Automate customer journey from inquiry to human handover
"""

import json
import os
import sys
import csv
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Tuple
from enum import Enum
from dataclasses import dataclass, asdict
import hashlib
import uuid

# Ensure UTF-8 stdout encoding on Windows
if sys.stdout and hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

# ============================================================================
# STEP 1: DATA MODELS & ENUMS
# ============================================================================

class PropertyType(Enum):
    APARTMENT = "شقة"
    VILLA = "فيلا"
    PENTHOUSE = "بنت هاوس"
    DUPLEX = "دوبلكس"

class FurnishingLevel(Enum):
    FULLY_FURNISHED = "مفروشة بالكامل"
    SEMI_FURNISHED = "نص فرش"
    UNFURNISHED = "فاضية"

class PropertyStatus(Enum):
    AVAILABLE = "متاحة"
    TAKEN = "مؤجرة"
    PENDING = "قيد المراجعة"
    INACTIVE = "معطلة"

class BotStep(Enum):
    STEP1_GREETING = 1
    STEP2_API_CHECK = 2
    STEP3_AVAILABILITY_REPORT = 3
    STEP4_DISCOVERY_PIVOT = 4
    STEP5_SCHEDULING = 5
    STEP6_HANDOVER = 6

@dataclass
class PropertyData:
    """Property Information Model"""
    code: str
    property_type: PropertyType
    bedrooms: int
    furnishing_level: FurnishingLevel
    location: str
    status: PropertyStatus
    last_updated: datetime
    price: float
    image_url: Optional[str] = None
    compound_name: Optional[str] = None
    
    def to_dict(self) -> Dict:
        return {
            "code": self.code,
            "property_type": self.property_type.value,
            "bedrooms": self.bedrooms,
            "furnishing_level": self.furnishing_level.value,
            "location": self.location,
            "status": self.status.value,
            "last_updated": self.last_updated.isoformat(),
            "price": self.price
        }

def _redact_phone(phone_number: Optional[str]) -> Optional[str]:
    """Console-safe phone: only the last 4 digits stay visible."""
    if not phone_number:
        return None
    visible_digits = 4 if len(phone_number) >= 4 else len(phone_number)
    return f"{'*' * max(len(phone_number) - visible_digits, 0)}{phone_number[-visible_digits:]}"


def _redact_email(email: Optional[str]) -> Optional[str]:
    """Console-safe email: first 2 local-part chars + domain stay visible."""
    if not email or "@" not in email:
        return email
    local_part, domain = email.split("@", 1)
    visible_local = local_part[:2]
    return f"{visible_local}{'*' * max(len(local_part) - len(visible_local), 0)}@{domain}"


def _sanitize_lead_summary(summary: Dict) -> Dict:
    """PII redaction for anything printed to console/logs."""
    sanitized = dict(summary)
    sanitized["phone_number"] = _redact_phone(summary.get("phone_number"))
    sanitized["email"] = _redact_email(summary.get("email"))
    return sanitized


@dataclass
class CustomerPreferences:
    """Customer Requirements Model"""
    property_type: Optional[PropertyType] = None
    bedrooms: Optional[int] = None
    furnishing_level: Optional[FurnishingLevel] = None
    location: Optional[str] = None
    compound_preference: Optional[str] = None
    near_workplace: Optional[str] = None
    near_school: Optional[str] = None
    must_haves: List[str] = None  # e.g., ["balcony", "elevator", "garden"]
    move_in_date: Optional[datetime] = None
    rental_duration_months: Optional[int] = None
    
    def __post_init__(self):
        if self.must_haves is None:
            self.must_haves = []

@dataclass
class LeadProfile:
    """Complete Customer Profile"""
    lead_id: str
    phone_number: str
    name: Optional[str] = None
    email: Optional[str] = None
    initial_inquiry_code: Optional[str] = None
    inquiry_timestamp: datetime = None
    preferences: CustomerPreferences = None
    matched_properties: List[PropertyData] = None
    scheduled_viewing: Optional[Dict] = None
    conversation_history: List[Dict] = None
    current_step: BotStep = BotStep.STEP1_GREETING
    
    def __post_init__(self):
        if self.preferences is None:
            self.preferences = CustomerPreferences()
        if self.matched_properties is None:
            self.matched_properties = []
        if self.conversation_history is None:
            self.conversation_history = []
        if self.inquiry_timestamp is None:
            self.inquiry_timestamp = datetime.now()

# ============================================================================
# STEP 2: SYSTEM PROMPT (Bot Persona)
# ============================================================================
#
# The full persona/tone/golden-rule prompt lives in
# system_prompt_and_deployment.py as SIERRA_ESTATES_COMPLETE_SYSTEM_PROMPT —
# this file used to carry its own shorter, strictly-subsumed copy of the same
# content, unreferenced by SierraBlueBot below (which is a scripted BotStep
# state machine, not an LLM call site, so neither prompt currently drives any
# behavior). Removed rather than kept in sync by hand; wire up the complete
# version from system_prompt_and_deployment.py whenever this bot is actually
# connected to an LLM.

# ============================================================================
# STEP 3: API INTEGRATION MOCK (Replace with real APIs)
# ============================================================================

class PropertyFinderAPI:
    """API for Property Finder & Master Inventory Integration"""
    
    def __init__(self, inventory_csv_path: Optional[str] = None):
        # Default mock database for test baseline
        self.properties_db: Dict[str, PropertyData] = {
            "SB001": PropertyData(
                code="SB001",
                property_type=PropertyType.APARTMENT,
                bedrooms=2,
                furnishing_level=FurnishingLevel.FULLY_FURNISHED,
                location="التجمع الخامس",
                status=PropertyStatus.AVAILABLE,
                last_updated=datetime.now(),
                price=15000,
                compound_name="Mountain View"
            ),
            "SB002": PropertyData(
                code="SB002",
                property_type=PropertyType.VILLA,
                bedrooms=3,
                furnishing_level=FurnishingLevel.SEMI_FURNISHED,
                location="التجمع الأول",
                status=PropertyStatus.TAKEN,
                last_updated=datetime.now() - timedelta(days=2),
                price=25000,
                compound_name="Palm Hills"
            )
        }
        
        # Load from canonical master inventory CSV if available
        self._load_master_inventory(inventory_csv_path)

    def _load_master_inventory(self, custom_path: Optional[str] = None) -> None:
        """Loads properties from master CSV into properties_db if found."""
        candidates = [
            custom_path,
            os.path.join(os.getcwd(), "Sierra_Estates_All_Units.csv"),
            os.path.join(os.path.dirname(__file__), "..", "..", "..", "Sierra_Estates_All_Units.csv"),
            os.path.join(os.getcwd(), "Sierra_Estates_All_Owners_Units.csv"),
        ]
        resolved_path = None
        for c in candidates:
            if c and os.path.exists(c):
                resolved_path = c
                break

        if not resolved_path:
            return

        try:
            with open(resolved_path, "r", encoding="utf-8-sig", errors="replace") as f:
                reader = csv.DictReader(f)
                count = 0
                for row in reader:
                    code = (row.get("Unit Code") or "").strip()
                    record_id = (row.get("Record ID") or "").strip()
                    primary_key = code or record_id
                    if not primary_key:
                        continue
                    
                    p_type_raw = (row.get("Property Type") or "").lower()
                    if "فيلا" in p_type_raw or "villa" in p_type_raw:
                        p_type = PropertyType.VILLA
                    elif "بنت" in p_type_raw or "penthouse" in p_type_raw:
                        p_type = PropertyType.PENTHOUSE
                    elif "دوبلكس" in p_type_raw or "duplex" in p_type_raw:
                        p_type = PropertyType.DUPLEX
                    else:
                        p_type = PropertyType.APARTMENT

                    furn_raw = (row.get("Furnishing Status") or "").lower()
                    if "كامل" in furn_raw or "fully" in furn_raw or "مفروش" in furn_raw:
                        furn = FurnishingLevel.FULLY_FURNISHED
                    elif "نص" in furn_raw or "semi" in furn_raw:
                        furn = FurnishingLevel.SEMI_FURNISHED
                    else:
                        furn = FurnishingLevel.UNFURNISHED

                    status_raw = (row.get("Listing Status") or "").lower()
                    status = PropertyStatus.AVAILABLE if "avail" in status_raw or "متاح" in status_raw else PropertyStatus.TAKEN

                    try:
                        price = float(row.get("Price (EGP)") or 0)
                    except (ValueError, TypeError):
                        price = 0.0

                    try:
                        bedrooms = int(float(row.get("Bedrooms") or 0))
                    except (ValueError, TypeError):
                        bedrooms = 0

                    loc = row.get("Compound / Project") or row.get("Location") or row.get("Zone / District") or "التجمع الخامس"
                    photo = row.get("Photo URLs") or None

                    prop = PropertyData(
                        code=primary_key,
                        property_type=p_type,
                        bedrooms=bedrooms,
                        furnishing_level=furn,
                        location=loc,
                        status=status,
                        last_updated=datetime.now(),
                        price=price,
                        image_url=photo,
                        compound_name=row.get("Compound / Project") or None
                    )
                    if code:
                        self.properties_db[code.upper()] = prop
                    if record_id:
                        self.properties_db[record_id.upper()] = prop
                    count += 1
        except Exception as e:
            # Fallback to in-memory items if parsing encounters issues
            pass
    
    def check_property_availability(self, code: str) -> Tuple[Optional[PropertyData], bool]:
        """
        Check if property exists and is available
        Returns: (PropertyData, is_available)
        """
        clean_code = code.strip().upper()
        # Direct check or case-insensitive check
        matched = self.properties_db.get(clean_code)
        if not matched:
            for k, v in self.properties_db.items():
                if k.upper() == clean_code or clean_code in k.upper():
                    matched = v
                    break

        if not matched:
            return None, False
        
        is_available = matched.status == PropertyStatus.AVAILABLE
        return matched, is_available
    
    def search_properties(self, preferences: CustomerPreferences) -> List[PropertyData]:
        """Search properties matching customer preferences"""
        results = []
        
        for prop in self.properties_db.values():
            if preferences.property_type and prop.property_type != preferences.property_type:
                continue
            if preferences.bedrooms and prop.bedrooms != preferences.bedrooms:
                continue
            if preferences.furnishing_level and prop.furnishing_level != preferences.furnishing_level:
                continue
            if preferences.location and preferences.location not in prop.location:
                continue
            if prop.status != PropertyStatus.AVAILABLE:
                continue
            
            results.append(prop)
        
        return results[:3]  # Return top 3 matches

class CRMSystem:
    """Mock CRM Integration (HubSpot/Notion equivalent)"""
    
    def __init__(self):
        self.leads_db = {}
    
    def create_lead(self, lead_profile: LeadProfile) -> str:
        """Create new lead in CRM"""
        lead_profile.lead_id = str(uuid.uuid4())
        self.leads_db[lead_profile.lead_id] = lead_profile
        print(f"✓ Lead created in CRM: {lead_profile.lead_id}")
        return lead_profile.lead_id
    
    def update_lead(self, lead_profile: LeadProfile) -> bool:
        """Update existing lead"""
        if lead_profile.lead_id in self.leads_db:
            self.leads_db[lead_profile.lead_id] = lead_profile
            print(f"✓ Lead updated: {lead_profile.lead_id}")
            return True
        return False
    
    def get_lead(self, lead_id: str) -> Optional[LeadProfile]:
        """Retrieve lead from CRM"""
        return self.leads_db.get(lead_id)

class WhatsAppAPI:
    """Mock WhatsApp Integration"""
    
    @staticmethod
    def send_message(phone_number: str, message: str, message_type: str = "text") -> bool:
        """Send WhatsApp message"""
        print(f"📱 WhatsApp -> {phone_number}")
        print(f"   {message[:80]}...")
        return True
    
    @staticmethod
    def send_reminder(phone_number: str, viewing_time: str, property_details: str) -> bool:
        """Send reminder before viewing"""
        message = f"📍 تذكير: لديك معاينة في {viewing_time}\n{property_details}"
        return WhatsAppAPI.send_message(phone_number, message)

class GoogleCalendarAPI:
    """Mock Google Calendar Integration"""
    
    @staticmethod
    def create_event(event_data: Dict) -> Dict:
        """Create calendar event for viewing"""
        event_id = str(uuid.uuid4())
        print(f"📅 Calendar event created: {event_id}")
        return {
            "event_id": event_id,
            "date": event_data.get("date"),
            "time": event_data.get("time"),
            "title": event_data.get("title"),
            "location": event_data.get("location")
        }
    
    @staticmethod
    def suggest_available_slots(duration_minutes: int = 60) -> List[Dict]:
        """Suggest available time slots"""
        suggestions = []
        base_date = datetime.now() + timedelta(days=1)
        
        for hour in [10, 14, 16]:
            suggestions.append({
                "date": base_date.strftime("%Y-%m-%d"),
                "time": f"{hour:02d}:00",
                "display": f"يوم {base_date.strftime('%A')} الساعة {hour}:00"
            })
        
        return suggestions

# ============================================================================
# STEP 4: CORE BOT LOGIC (6-Step Workflow)
# ============================================================================

class SierraBlueBot:
    """Main Bot Engine - Orchestrates entire customer journey"""
    
    def __init__(self):
        self.property_api = PropertyFinderAPI()
        self.crm = CRMSystem()
        self.whatsapp = WhatsAppAPI()
        self.calendar = GoogleCalendarAPI()
        self.current_lead = None
    
    def process_inquiry(self, phone_number: str, reference_code: str = None) -> str:
        """
        STEP 1 & 2: Greeting + API Check
        Entry point for customer inquiry
        """
        print(f"\n{'='*70}")
        print(f"STEP 1-2: 🎯 GREETING & AVAILABILITY CHECK")
        print(f"{'='*70}\n")
        
        # Create lead profile
        lead = LeadProfile(
            lead_id=None,
            phone_number=phone_number,
            initial_inquiry_code=reference_code,
            current_step=BotStep.STEP1_GREETING
        )
        
        # Create in CRM
        self.crm.create_lead(lead)
        self.current_lead = lead
        
        # Bot greeting message
        greeting = f"""أهلاً بحضرتك في سييرا بلو، مستشارك العقاري الذكي. 
ثواني هراجع السيستم حالاً عشان أتأكدلك إذا كانت الوحدة دي (كود: {reference_code}) لسه متاحة ولا لأ.

وبستأذنك عقبال ما أراجع، أعرف من حضرتك: 
- ناوي تنقل إمتى بالظبط؟ 
- ومدة الإيجار المطلوبة قد إيه؟"""
        
        print("🤖 BOT:", greeting)
        lead.conversation_history.append({
            "role": "bot",
            "message": greeting,
            "timestamp": datetime.now().isoformat()
        })
        
        # Step 2: API Check
        if reference_code:
            property_data, is_available = self.property_api.check_property_availability(reference_code)
            
            if property_data:
                self._step3_availability_report(property_data, is_available)
            else:
                self._availability_not_found(reference_code)
        
        return lead.lead_id
    
    def _step3_availability_report(self, property_data: PropertyData, is_available: bool):
        """
        STEP 3: Availability Report (Transparency)
        """
        print(f"\n{'='*70}")
        print(f"STEP 3: 📊 AVAILABILITY REPORT")
        print(f"{'='*70}\n")
        
        status_text = "متاحة ✓" if is_available else "للأسف تم تأجيرها ✗"
        last_update = property_data.last_updated.strftime("%d/%m/%Y")
        
        report = f"""شكراً لانتظارك. أنا راجعت بيانات الوحدة، ووفقاً لآخر تحديث للإعلان يوم {last_update}، 
الوحدة دي حالياً {status_text}

**تفاصيل الوحدة:**
📍 المنطقة: {property_data.location}
🏠 النوع: {property_data.property_type.value}
🛏️ عدد الغرف: {property_data.bedrooms}
🛋️ الفرش: {property_data.furnishing_level.value}
💰 السعر: {property_data.price:,} جنيه

وعموماً، إحنا في سييرا بلو بنعمل مسح شامل للماركت كله بالذكاء الاصطناعي، 
وكل الوحدات اللي بنرشحها حقيقية 100% ونزلنا عاينّاها بنفسنا."""
        
        print("🤖 BOT:", report)
        self.current_lead.conversation_history.append({
            "role": "bot",
            "message": report,
            "timestamp": datetime.now().isoformat()
        })
        
        # Move to Step 4
        self.current_lead.current_step = BotStep.STEP4_DISCOVERY_PIVOT
        self._step4_discovery_pivot()
    
    def _availability_not_found(self, code: str):
        """Handle case when property is not found"""
        message = f"""عذراً يا فندم، الوحدة برقم {code} لم نتمكن من العثور عليها في النظام.
قد تكون الوحدة قديمة أو الكود غير صحيح.

لكن لا تقلق! إحنا قادرين نوفر لك خيارات أفضل من السوق كله.
تفضل، أعرفني بالتفاصيل اللي بتدور عليها؟"""
        
        print("🤖 BOT:", message)
        self.current_lead.conversation_history.append({
            "role": "bot",
            "message": message,
            "timestamp": datetime.now().isoformat()
        })
        
        self.current_lead.current_step = BotStep.STEP4_DISCOVERY_PIVOT
        self._step4_discovery_pivot()
    
    def _step4_discovery_pivot(self):
        """
        STEP 4: Discovery Pivot
        Transform from property inquirer to consulting customer
        """
        print(f"\n{'='*70}")
        print(f"STEP 4: 🔄 DISCOVERY PIVOT (Qualification)")
        print(f"{'='*70}\n")
        
        pivot_message = """عشان أقدر أساعدك توصل لأفضل عقار بأحسن سعر من السوق كله، 
أستأذنك أعرف طلبك إيه تحديداً؟ 
هسألك كام سؤال سريع عشان السيستم يفلترلك أحسن الاختيارات.

**السؤال الأول:**
بتدور على شقة ولا فيلا؟ ومحتاج كم غرفة نوم؟"""
        
        print("🤖 BOT:", pivot_message)
        self.current_lead.conversation_history.append({
            "role": "bot",
            "message": pivot_message,
            "timestamp": datetime.now().isoformat()
        })
        
        self.current_lead.current_step = BotStep.STEP4_DISCOVERY_PIVOT
    
    def collect_customer_preferences(self, 
                                    property_type: PropertyType,
                                    bedrooms: int,
                                    furnishing_level: FurnishingLevel,
                                    location: str,
                                    must_haves: List[str] = None) -> List[PropertyData]:
        """
        Collect preferences from customer and search for matches
        """
        print(f"\n{'='*70}")
        print(f"STEP 4: 📋 PREFERENCE COLLECTION")
        print(f"{'='*70}\n")
        
        # Update preferences
        self.current_lead.preferences = CustomerPreferences(
            property_type=property_type,
            bedrooms=bedrooms,
            furnishing_level=furnishing_level,
            location=location,
            must_haves=must_haves or []
        )
        
        # Search for matching properties
        matches = self.property_api.search_properties(self.current_lead.preferences)
        self.current_lead.matched_properties = matches
        
        acknowledgment = f"""ممتاز يا فندم! فهمت احتياجاتك:
✓ {property_type.value} بـ {bedrooms} غرف نوم
✓ {furnishing_level.value}
✓ في منطقة {location}

أنا دلوقتي بحث في كل السوق... ولقيت {len(matches)} وحدات مطابقة لطلبك!"""
        
        print("🤖 BOT:", acknowledgment)
        
        if matches:
            for i, prop in enumerate(matches, 1):
                print(f"\n📌 الوحدة #{i}:")
                print(f"   - الموقع: {prop.location}")
                print(f"   - السعر: {prop.price:,} جنيه")
                print(f"   - الحالة: {prop.status.value}")
        
        self._step5_schedule_viewing()
        return matches
    
    def _step5_schedule_viewing(self):
        """
        STEP 5: Schedule Viewing Automation
        """
        print(f"\n{'='*70}")
        print(f"STEP 5: 📅 SCHEDULING AUTOMATION")
        print(f"{'='*70}\n")
        
        # Get available time slots
        slots = self.calendar.suggest_available_slots()
        
        scheduling_message = f"""ممتاز يا فندم. أنا جهزت محفظة عقارية مبدئية ليك. 
السيستم بيقترح علينا نحدد ميعاد معاينة عشان تشوف أفضل 3 وحدات مطابقة لطلبك في خروجة واحدة.

**الخيارات المتاحة:**
1️⃣ {slots[0]['display']}
2️⃣ {slots[1]['display']}
3️⃣ {slots[2]['display']}

إيه رأي حضرتك؟"""
        
        print("🤖 BOT:", scheduling_message)
        self.current_lead.conversation_history.append({
            "role": "bot",
            "message": scheduling_message,
            "timestamp": datetime.now().isoformat()
        })
        
        self.current_lead.current_step = BotStep.STEP5_SCHEDULING
    
    def confirm_viewing_appointment(self, slot_index: int):
        """
        Confirm viewing appointment and create calendar event
        """
        print(f"\n{'='*70}")
        print(f"STEP 5: ✅ APPOINTMENT CONFIRMATION")
        print(f"{'='*70}\n")
        
        slots = self.calendar.suggest_available_slots()
        selected_slot = slots[slot_index]
        
        # Create calendar event
        event = self.calendar.create_event({
            "title": f"معاينة عقارات - {self.current_lead.phone_number}",
            "date": selected_slot["date"],
            "time": selected_slot["time"],
            "location": "سييرا بلو - مكتب التجمع"
        })
        
        self.current_lead.scheduled_viewing = {
            "event_id": event["event_id"],
            "date": selected_slot["date"],
            "time": selected_slot["time"],
            "properties": [p.code for p in self.current_lead.matched_properties]
        }
        
        # Update CRM
        self.crm.update_lead(self.current_lead)
        
        # Send WhatsApp confirmation
        confirmation_message = f"""✅ تم تأكيد الموعد بنجاح!

📅 **موعد المعاينة:**
التاريخ: {selected_slot['date']}
الوقت: {selected_slot['time']}

📍 **الموقع:**
سييرا بلو - مكتب التجمع الخامس

📱 في أي سؤال، تواصل معنا على الواتس!"""
        
        print("🤖 BOT:", confirmation_message)
        self.whatsapp.send_message(self.current_lead.phone_number, confirmation_message)
        
        # Move to Step 6
        self._step6_human_handover()
    
    def _step6_human_handover(self):
        """
        STEP 6: Handover to Human Agent
        """
        print(f"\n{'='*70}")
        print(f"STEP 6: 🤝 HUMAN HANDOVER")
        print(f"{'='*70}\n")
        
        # Mark lead as ready for handover
        self.current_lead.current_step = BotStep.STEP6_HANDOVER
        
        # Generate Lead Profile Summary
        lead_summary = self._generate_lead_summary()
        
        # Send notification to human agent (Push Notification)
        self._notify_agent(lead_summary)
        
        # Send final message to customer
        final_message = """تم تسجيل بياناتك وحجز الموعد المبدئي. 
المستشار العقاري المتخصص بتاعنا هيراجع الاختيارات دي شخصياً 
وهيكلم حضرتك خلال ساعة بالكتير عشان يأكد معاك كل التفاصيل وخطة المعاينة.

يومك سعيد ونتمنى لك رحلة بحث مريحة مع سييرا بلو! 🎉"""
        
        print("🤖 BOT:", final_message)
        
        self.current_lead.conversation_history.append({
            "role": "bot",
            "message": final_message,
            "timestamp": datetime.now().isoformat()
        })
        
        # Update CRM final time
        self.crm.update_lead(self.current_lead)
    
    def _generate_lead_summary(self) -> Dict:
        """Generate comprehensive lead profile for agent"""
        summary = {
            "lead_id": self.current_lead.lead_id,
            "phone_number": self.current_lead.phone_number,
            "name": self.current_lead.name,
            "email": self.current_lead.email,
            "inquiry_timestamp": self.current_lead.inquiry_timestamp.isoformat(),
            "preferences": {
                "property_type": self.current_lead.preferences.property_type.value if self.current_lead.preferences.property_type else None,
                "bedrooms": self.current_lead.preferences.bedrooms,
                "furnishing_level": self.current_lead.preferences.furnishing_level.value if self.current_lead.preferences.furnishing_level else None,
                "location": self.current_lead.preferences.location,
                "must_haves": self.current_lead.preferences.must_haves
            },
            "matched_properties": [p.to_dict() for p in self.current_lead.matched_properties],
            "viewing_appointment": self.current_lead.scheduled_viewing,
            "conversation_count": len(self.current_lead.conversation_history)
        }
        
        return summary
    
    def _notify_agent(self, lead_summary: Dict):
        """Send notification to human agent"""
        print("\n" + "🔔 "*10)
        print("⚡ AGENT NOTIFICATION - NEW QUALIFIED LEAD")
        print("🔔 "*10)
        print(json.dumps(lead_summary, ensure_ascii=False, indent=2))
        print("\n✓ Agent will contact customer within 1 hour\n")

# ============================================================================
# STEP 5: ANALYTICS & METRICS
# ============================================================================

class BotAnalytics:
    """Track bot performance and conversion rates"""
    
    def __init__(self):
        self.metrics = {
            "total_inquiries": 0,
            "completed_discovery": 0,
            "scheduled_viewings": 0,
            "handovers": 0,
            "conversion_rate": 0.0,
            "avg_messages_per_lead": 0,
            "step_abandonment": {}
        }
    
    def track_inquiry(self):
        self.metrics["total_inquiries"] += 1
    
    def track_handover(self, lead: LeadProfile):
        self.metrics["handovers"] += 1
        if lead.scheduled_viewing:
            self.metrics["scheduled_viewings"] += 1
        self.metrics["avg_messages_per_lead"] = (
            self.metrics["avg_messages_per_lead"] + 
            len(lead.conversation_history)
        ) / 2
    
    def get_conversion_rate(self) -> float:
        if self.metrics["total_inquiries"] == 0:
            return 0.0
        return (self.metrics["handovers"] / self.metrics["total_inquiries"]) * 100
    
    def print_report(self):
        print("\n" + "="*70)
        print("📊 BOT PERFORMANCE REPORT")
        print("="*70)
        print(f"Total Inquiries: {self.metrics['total_inquiries']}")
        print(f"Completed Handovers: {self.metrics['handovers']}")
        print(f"Scheduled Viewings: {self.metrics['scheduled_viewings']}")
        print(f"Conversion Rate: {self.get_conversion_rate():.1f}%")
        print(f"Avg Messages per Lead: {self.metrics['avg_messages_per_lead']:.1f}")
        print("="*70 + "\n")

# ============================================================================
# STEP 6: USAGE EXAMPLE
# ============================================================================

if __name__ == "__main__":
    print("\n" + "█"*70)
    print("🏢 SIERRA BLUE AI BOT - COMPLETE WORKFLOW DEMONSTRATION")
    print("█"*70)
    
    # Initialize bot and analytics
    bot = SierraBlueBot()
    analytics = BotAnalytics()
    
    # Simulate customer inquiry
    print("\n" + "🎯 "*15)
    print("SIMULATING CUSTOMER INQUIRY...")
    print("🎯 "*15)
    
    # Step 1-2: Process inquiry with reference code
    analytics.track_inquiry()
    lead_id = bot.process_inquiry(
        phone_number="+201001234567",
        reference_code="SB001"
    )
    
    # Simulate customer response with preferences
    print("\n" + "📝 "*15)
    print("CUSTOMER PROVIDES PREFERENCES...")
    print("📝 "*15)
    
    matched = bot.collect_customer_preferences(
        property_type=PropertyType.APARTMENT,
        bedrooms=2,
        furnishing_level=FurnishingLevel.FULLY_FURNISHED,
        location="التجمع",
        must_haves=["balcony", "elevator"]
    )
    
    # Step 5: Confirm viewing appointment
    print("\n" + "⏰ "*15)
    print("CUSTOMER SELECTS TIME SLOT...")
    print("⏰ "*15)
    
    bot.confirm_viewing_appointment(slot_index=0)
    
    # Track handover
    analytics.track_handover(bot.current_lead)
    
    # Print analytics
    analytics.print_report()
    
    # Print final lead profile
    print("\n" + "="*70)
    print("📋 FINAL LEAD PROFILE (Ready for Agent Handoff)")
    print("="*70)
    print(json.dumps(
        _sanitize_lead_summary(bot._generate_lead_summary()),
        ensure_ascii=False,
        indent=2
    ))
