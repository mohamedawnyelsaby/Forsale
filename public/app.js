// The page. Extracted from index.html for issue 6 (a script-src without unsafe-inline cannot allow an inline script).
// Nothing in it changed in the move.
const $=id=>document.getElementById(id);
const I={
en:{admStuck:'stuck',admCopy:'Copy the address',admCopyOk:'Address copied',admTxid:'Refund transaction id',admTxidPh:'refund txid (optional)',resRefundSent:'Refund sent',susTitle:'Your account is suspended',susBody:'You can still read everything, but you cannot post a listing, reserve a home, send messages, add team members or save a search until this is lifted.',susContact:'Questions: ',admConsole:'Owner console',admTab_overview:'Overview',admTab_reports:'Reports',admTab_money:'Money',admTab_companies:'Companies',admTab_funnel:'Funnel',admTab_users:'Users',admTab_audit:'Audit',admNo:'The owner console is not available to this account.',ovWindow:'The last 14 days',ovAccounts:'New accounts',ovListings:'New listings',ovPayments:'Payments by status',ovReservations:'Reservations by status',ovFlagged:'Flagged listings open',ovRefunds:'Refunds due',ovPerDay:'Per day',ovSchema:'Missing migrations',ovIncidents:'Open incidents',ovCheckedAt:'checks computed',ovBlind:'What is not watched',ovDetectedBy:'detected by',ovBlindDeclared:'declared blind',ovIncidentNone:'No incident is recorded.',ovIncidentUnreadable:'The incident table could not be read.',ovIncidentTruncated:'This list is cut at 100 - there are more.',ovIncidentAsOf:'The beacon last answered at',ovUnreadable:'could not be read',ovIncidentNever:'No beacon has answered since this database was created.',incOpen:'open',incAck:'acknowledged, still open',incAckBtn:'Acknowledge',incQuietUntil:'acknowledgement ends',ovChecks:'Money checks',ovCheckUnavailable:'could not run',ovJobs:'Job heartbeats',ovJobNoDate:'no run recorded',ovJobFuture:'a run is dated in the future - the clock or the write is wrong',ovJobUnknown:'could not be read - the run log did not answer',ovJobNever:'never ran',ovJobOk:'last ran',ovJobGrace:'first run pending',ovJobStale:'stale',ovJobError:'last error',admSt_completed:'completed',admSt_unapplied:'unapplied',admSt_refund_due:'refund due',admSt_refunded:'refunded',admSt_approved:'approved',admSt_cancelled:'cancelled',admSt_paid:'paid',admSt_confirmed:'confirmed',admSt_expired:'expired',admOpenListing:'Open the listing',admSeller:'Seller',admNoReports:'No reports recorded',admUserSearchPh:'Username, 3 letters or more',admSearch:'Search',admJoined:'Joined',admRole:'Role',admCompany:'Company',admSuspendedOn:'Suspended',admNotSuspended:'Not suspended',admListingsBy:'Listings by status',admResBy:'Reservations by status',admPayBy:'Payments by status',admRepBy:'Reports against their listings',admSuspend:'Suspend',admUnsuspend:'Unsuspend',admUserNone:'No account found.',admUserMin:'Type at least 3 letters.',admNoCounts:'none',admAuditAction:'Action',admAuditTarget:'Target',admAuditMore:'Load more',admAuditNone:'Nothing recorded yet.',admAuditAll:'All actions',admAct_user_suspend:'account suspended',admAct_user_unsuspend:'suspension lifted',admAct_company_verify:'company verified',admAct_company_unverify:'badge removed',admAct_listing_restore:'listing restored',admAct_listing_delete:'listing deleted',admAct_listing_review_clear:'photo flag cleared',admAct_payment_refunded:'refund recorded',admAct_payment_retry:'payment retried',admAct_listing_publish:'listing published without its fee',admPending:'Waiting for payment',admPendingWhy:'Published without its fee, with the reason recorded.',admPendingNone:'No listing is waiting for payment.',admPublish:'Publish',trustSince:'On Forsale since',trustConfirmed:'confirmed',trustReleased:'released or expired',photoViewer:'Photo viewer',propDetails:'Property details',removeIt:'Remove',saveBtn:'Save',voice:'Voice',voiceSearch:'Voice search',savedSearchOk:'Search saved ✔',upTo150:'Up to 150 π',upTo300:'Up to 300 π',upTo800:'Up to 800 π',n1:'Properties',n2:'Why Forsale',n3:'Ask Marwan',login:'Connect Pi',eyebrow:'The global property marketplace',h1:'Find your place <em>anywhere</em> on Earth.',sub:'Homes, villas and commercial spaces from around the world — reserve and pay in Pi.',where:'Search properties',wph:'City or keyword',type:'Type',any:'Any type',apt:'Apartment',villa:'Villa',com:'Commercial',land:'Land',budget:'Budget',anyp:'Any price',search:'Search',s1:'Pay in Pi',s2:'Property advisor',s3:'Two languages',feat:'Featured properties',featp:'Sample listings. Real properties are coming soon.',all:'All',why:'Built for a borderless market',f1t:'Pay in Pi',f1:'Settle purchases and listing fees in Pi — fast, borderless, no banks in the middle.',f2t:'Marwan, your AI advisor',f2:'Describe your dream home in any language and get matched instantly.',f3t:'Listed by Pi accounts',f3:'Every listing is posted from a signed-in Pi account, so you always see who put it up.',aiE:'Meet Marwan',aiH:'Tell Marwan what you dream of. He’ll find it.',aiP:'Ask in plain language — budget, city, style. Our advisor compares listings and explains the trade-offs.',aiph:'Describe your dream home',send:'Send',t1:'Home',n4:'Sell',mine:'My listings',myres:'My reservations',addl:'Add listing',st_pending:'Awaiting payment',st_active:'Live',st_hidden:'Hidden',st_sold:'Sold',act_edit:'Edit',act_hide:'Hide',act_show:'Show',act_sold:'Mark sold',act_del:'Delete',act_pay:'Pay to publish',act_view:'View',confirmDel:'Delete this listing?',resCount:'reservations',resCount1:'reservation',noRes:'No reservations yet',noMine:'You have no listings yet.',noMyRes:'You have no reservations.',sD:'Description (optional)',sPh:'Photos (up to 10)',addPh:'+ Add photos',uploading:'Uploading…',photoFail:'Photo upload failed',saveCh:'Save changes',edTitle:'Edit listing',saved2:'Saved ✔',bedsAny:'Any beds',novoice:'Voice input is not supported here',reservedOk:'Reserved ✔ The seller can now see your reservation.',ownRes:'You cannot reserve your own listing.',dbsellp:'Add your property with photos. You pay a 1 π listing fee when you publish.',cover:'Tap a photo to make it the cover',dbOff:'This needs the database to be set up.',loadFail:'Could not load. Please try again.',noneDb:'No homes listed in this area yet.',noPins:'No listings with a map point in this view.',skip:'Skip to content',newchat:'New chat',newok:'New conversation started',showAll:'Show all',more:'Load more',sort:'Sort',listV:'List',mapV:'Map',mapHint:'Tap a pin to open the listing',sortF:'Featured',sortA:'Price: low to high',sortD:'Price: high to low',sortM:'Largest area',signout:'Sign out',signedout:'Signed out',cancelB:'Cancel',saveSearch:'Save this search',savedSearchAgain:'That search is already saved',saveSearchFull:'You can keep up to 10 saved searches',saveSearchBad:'That search cannot be saved',saveSearchEmpty:'Pick a filter first',alerts:'Alerts',alertsTitle:'Your alerts',alertsEmpty:'No saved searches yet. Save a search from the filters bar and its new listings show up here.',alertsNew:'new since you last looked',alertsNoneNew:'nothing new',alertsOpen:'Show',alertsDelete:'Delete this saved search',alertsDeleted:'Saved search deleted',alertsArea:'Map area',alertsAny:'All homes',alertsLoading:'Checking…',geoTitle:'Location on the map',geoSet:'Location set',geoClear:'Remove the pin',geoOpt:'Optional. Tap the map to place a pin. Buyers see it rounded to about 100 m; you see the exact point.',geoFail:'The map could not load. You can still publish without a pin.',mapFail:'The map could not load.',expBtn:'Export my data',expOk:'Export downloaded ✔',expErr:'Export failed. Please try again.',delBtn:'Delete my account',delTitle:'Delete your account',delSub:'This cannot be undone, and the account will not be able to sign in again.',delL1:'Your username and company name are removed.',delL2:'Your listings are deleted and their photos are removed from storage.',delL3:'The messages you wrote are replaced with “[deleted]”. Your payment records stay, without your name.',delPh:'Type your username to confirm',delGo:'Delete my account',delNeed:'Type your username exactly to confirm.',delBlocked:'You have a reservation in progress or a payment still being settled, so the account cannot be deleted yet.',delFail:'Could not delete the account. Please try again.',delOk:'Your account was deleted',delBusy:'Deleting…',privacy:'Privacy',terms:'Terms',builtOn:'Built on Pi Network',resFee:'Reservation fee:',resNote:'paid in Pi · the final price is agreed with the seller',resClosed:'Reservations are paused.',resClosedNote:'No new reservation can be paid for now. A reservation you already made keeps working, including its messages with the seller.',msgSeller:'Message the seller',slow:'Marwan is taking too long. Please try again.',askm:'Ask Marwan',askph:'Ask about this property',askhi:'Hi, I’m Marwan. Ask me anything about this property.',takeIntro:'Get a quick, balanced take from Marwan on this property.',takeBtn:'Get Marwan’s take',thinking:'Marwan is thinking…',loading:'Loading…',advisor:'AI advisor',disc:'AI can make mistakes.',q1:'Who is this property best for?',q2:'What are the pros and cons?',q3:'Compare it with the other listings',about:'About this property',feats:'Features',locn:'Location',mapsoon:'Interactive map coming soon',seller:'Listed by',sowner:'Sample owner',noSeller:'Seller name not shown',noPhotos:'No listing photos yet. Illustration only.',noDescription:'No description was provided.',noPoint:'No map point was provided.',similar:'Similar properties',share:'Share',copied:'Link copied',contact:'Contact owner',ph_ext:'Exterior',ph_liv:'Living room',ph_kit:'Kitchen',ph_bed:'Bedroom',ph_bat:'Bathroom',ph_view:'View',ph_lobby:'Lobby',ph_aer:'Aerial',illus:'Illustrative photography for a sample listing',noteS:'Sample listing: photos and details are illustrative.',back:'Back',guest:'Guest',conn:'Connected with Pi',notconn:'Not connected',saved:'Saved homes',sell:'Sell your property',lang:'Language',theme:'Theme',signin:'Connect Pi',close:'Close',sellp:'Pay a 1 π listing fee to publish. Demo: your listing stays until you refresh the page.',sT:'Title',sC:'City, country',sP:'Price in π',sB:'Beds',sBa:'Baths',sA:'Area m²',sGo:'Pay 1 π & publish',errF:'Please enter a title, city and a price.',pub:'Listing published ✔',soon:'Offers are coming soon.',demoBuy:'This is a demo listing — reservation is disabled.',sampleBtn:'Sample listing',sampleBuy:'This is a sample listing, so it cannot be reserved. Real listings are coming soon.',sampleNote:'Illustrative listing. Reservations open when real listings go live.',sampleTag:'Sample',t2:'Explore',t3:'Marwan',t4:'Saved',t5:'Account',nosaved:'No saved homes yet — tap ♥ on a listing.',hi:'Hi! I\'m Marwan, your Forsale advisor. What kind of place are you looking for?',s_1:'Villa by the sea',s_2:'Best value per m²',s_3:'Cheapest apartment',beds:'Beds',baths:'Baths',area:'m²',buy:'Reserve with Pi',offer:'Make an offer',none:'No properties match.',login1:'Connect Pi first (open in Pi Browser)',ok:'Done ✔',cancel:'Cancelled',payRefused:'The server did not accept this payment.',payNoNet:'Could not reach the server, so the payment was cancelled.',payFinishing:'Payment received. Finishing it now. If you close this page it still completes on its own.',err:'Something went wrong',report:'Report this listing',rptTitle:'Why are you reporting it?',rptSpam:'Spam',rptScam:'Scam or fraud',rptWrong:'Wrong information',rptOff:'Offensive content',rptOther:'Something else',rptCancel:'Close',rptThanks:'Thanks, we will review it',rptOwn:'You cannot report your own listing',demoTitle:'Demo: look around as',demoBuyer:'Enter as a buyer',demoSeller:'Enter as a seller',demoCompany:'Enter as a company',demoNote:'A demo on a preview build only. No Pi sign-in, no payments, sample data.',demoOff:'Could not start the demo.',demoPay:'Demo payment: nothing leaves your wallet on this preview.',demoPayNote:'Preview only. Pi is not called and no Pi moves.',roleTitle:'How will you use Forsale?',roleSub:'Pick one now. You can change it later from your account.',roleBuyer:'I want to buy',roleBuyerD:'Save homes, reserve with Pi, and follow the requests you make.',roleSeller:'I am selling a property',roleSellerD:'List your property and answer the reservation requests on it.',roleCompany:'A real-estate company',roleCompanyD:'A team listing many properties under one name.',roleCoName:'Company name',roleCoPh:'e.g. Nile Realty',roleGo:'Continue',roleNeedName:'Enter the company name (2-120 characters).',roleSaved:'Role saved ✔',roleSavedErr:'Could not save the role.',roleLabel:'Role',roleChange:'Change role',rolePick:'Choose a role',rBuyer:'Buyer',rSeller:'Seller',rCompany:'Company',dash:'Dashboard',dashBuyer:'Buyer dashboard',dashSeller:'Seller dashboard',dashCompany:'Company dashboard',stats:'At a glance',savedHomes:'Saved homes',savedSearch:'Saved searches',savedSoon:'Saved searches arrive with search v2.',myReq:'My requests',noReq:'No requests yet.',reqCount:'requests',reqCount1:'request',buyerEmpty:'You have not reserved anything yet.',savedEmpty:'No saved homes yet — tap ♥ on a listing.',waiting:'Waiting on you',wNeedsPay:'awaiting payment',wNewReq:'reservations to answer',wNewReq1:'reservation to answer',allClear:'Nothing is waiting on you.',team:'Team',teamAdd:'Add a teammate',teamPh:'Their Pi username',teamAddBtn:'Add',teamAdded:'Teammate added ✔',teamRemoved:'Teammate removed',noTeam:'No teammates yet — you are listing on your own.',teamSelf:'You are the company.',teamUnknown:'That Pi user has not signed in to Forsale yet.',postedBy:'posted by',posts:'listings posted',posts1:'listing posted',mOwner:'owner',mMember:'member',coListings:'Company listings',coRequests:'Requests across the company',coNone:'No listings yet. Add the first one.',viewListing:'View',reqOn:'on',changeRoleWarn:'A company with listings or a team cannot switch away from the company role.',admTitle:'Admin: company verification',admSub:'Only the platform owner can verify a company, never the company itself. The badge means the company\u2019s identity and documents were reviewed on the date shown. It is not a guarantee of any listing.',admVerify:'Verify',admUnverify:'Remove badge',admVerified:'Verified',admNot:'Unverified',admConfirm:'Confirm',admCancel:'Cancel',admNotePh:'What was reviewed (5 to 500 characters)',admNoteNeed:'Write what was reviewed first.',admDone:'Saved \u2714',admNone:'No companies yet.',admNoMig:'The verification columns are not in this database yet.',coVerified:'Verified company',coUnverified:'Unverified company',coBadgeOn:'Documents reviewed on',coExplain:'This badge means the company\u2019s identity and documents were reviewed on the date shown. It is not a guarantee of any listing.',coRenameWarn:'Changing the company name removes the verification: the badge belongs to the name that was reviewed.',coYourStatus:'Your company',coContactSoon:'Contact details are being added.',st_reserved:'Reserved',st_confirmed:'Confirmed',st_expired:'Expired',resExpires:'Held until',resRefundPending:'Your Pi is being refunded by hand. The seller released this reservation.',resConfirm:'Confirm the sale',resRelease:'Release it',resConfirmAsk:'Confirm the sale? The listing becomes sold and the buyer keeps the home.',resReleaseAsk:'Release this reservation? The home goes back on the market and the buyer must be refunded in Pi.',refundPolicy:'If the seller releases the reservation or does not answer within the hold period, your Pi is refunded by hand. The reservation fee is not part of the price.',availOnly:'Available only',availAll:'All homes',reservedTag:'Reserved',resGone:'This listing was withdrawn by its owner',resGoneNote:'Your record of the reservation is kept. The messages thread stays open.',msgTitle:'Messages',msgPh:'Write a message',msgSend:'Send',msgClosed:'This conversation is closed. The reservation was resolved more than 30 days ago.',msgNone:'No messages yet. Say hello.',msgOpen:'Message',msgUnread:'new',admFlagged:'Flagged listings',admReview:'Photos to review',admReviewWhy:'this photo was also uploaded by another account',admReviewNone:'Nothing is waiting for review.',admClear:'Clear flag',admClearNeed:'Write what you checked first.',admPayments:'Money waiting',admOverview:'Activity',admFunnel:'Funnel (counts per day)',admFunnelNone:'No events recorded yet.',ev_view:'views',ev_search:'searches',ev_ask_marwan:'questions to Marwan',ev_reserve_start:'reservations started',ev_reserve_paid:'reservations paid',ev_listing_create:'listings created',ev_listing_paid:'listings paid',ev_share:'shares',admRestore:'Put it back',admDelete:'Delete it',admRefunded:'Refund sent',admRetry:'Retry the effect',admA2U:'Refund from the app wallet',admNoFlagged:'Nothing is flagged.',admNoPayments:'Nothing is waiting.',admAsk:'Confirm?',admReports:'reports',admAmount:'amount',admNothing:'Nothing recorded yet.'},
ar:{admStuck:'عالق',admCopy:'نسخ العنوان',admCopyOk:'تم نسخ العنوان',admTxid:'معرّف معاملة الاسترداد',admTxidPh:'معرّف الاسترداد (اختياري)',resRefundSent:'تم إرسال الاسترداد',susTitle:'حسابك موقوف',susBody:'يمكنك القراءة كالمعتاد، لكن لا يمكنك نشر إعلان ولا حجز عقار ولا إرسال رسائل ولا إضافة أعضاء فريق ولا حفظ بحث حتى يُرفع الإيقاف.',susContact:'للاستفسار: ',admConsole:'لوحة المالك',admTab_overview:'نظرة عامة',admTab_reports:'البلاغات',admTab_money:'المال',admTab_companies:'الشركات',admTab_funnel:'المسار',admTab_users:'الحسابات',admTab_audit:'سجل التدقيق',admNo:'لوحة المالك غير متاحة لهذا الحساب.',ovWindow:'آخر 14 يومًا',ovAccounts:'حسابات جديدة',ovListings:'إعلانات جديدة',ovPayments:'المدفوعات حسب الحالة',ovReservations:'الحجوزات حسب الحالة',ovFlagged:'إعلانات مُبلَّغ عنها مفتوحة',ovRefunds:'استردادات مستحقة',ovPerDay:'يومًا بيوم',ovSchema:'ترحيلات ناقصة',ovIncidents:'بلاغات مفتوحة',ovCheckedAt:'حُسبت الفحوص',ovBlind:'ما لا يُراقَب',ovDetectedBy:'يكشفه',ovBlindDeclared:'معلن كغير مرئي',ovIncidentNone:'لا يوجد بلاغ مسجّل.',ovIncidentUnreadable:'تعذّرت قراءة جدول البلاغات.',ovIncidentTruncated:'القائمة مقطوعة عند ١٠٠ — هناك المزيد.',ovIncidentAsOf:'آخر إجابة من البيكون في',ovUnreadable:'تعذّرت القراءة',ovIncidentNever:'لم يجب البيكون منذ إنشاء قاعدة البيانات.',incOpen:'مفتوح',incAck:'مُطّلع عليه، وما زال مفتوحًا',incAckBtn:'اطّلعت عليه',incQuietUntil:'ينتهي الاطّلاع في',ovChecks:'فحوص الأموال',ovCheckUnavailable:'لم يعمل',ovJobs:'نبض المهام',ovJobNever:'لم يعمل بعد',ovJobNoDate:'لا تشغيل مسجّل',ovJobFuture:'هناك تشغيل بتاريخ مستقبلي — الساعة أو الكتابة خطأ',ovJobUnknown:'تعذّرت قراءته — سجل التشغيل لم يجب',ovJobOk:'آخر تشغيل',ovJobGrace:'لم يعمل بعد (فترة سماح)',ovJobStale:'متوقف',ovJobError:'آخر خطأ',admSt_completed:'مكتملة',admSt_unapplied:'غير مطبقة',admSt_refund_due:'استرداد مستحق',admSt_refunded:'مستردة',admSt_approved:'معتمدة',admSt_cancelled:'ملغاة',admSt_paid:'مدفوعة',admSt_confirmed:'مؤكدة',admSt_expired:'منتهية',admOpenListing:'افتح الإعلان',admSeller:'البائع',admNoReports:'لا بلاغات مسجّلة',admUserSearchPh:'اسم المستخدم، 3 أحرف أو أكثر',admSearch:'بحث',admJoined:'تاريخ الانضمام',admRole:'الدور',admCompany:'الشركة',admSuspendedOn:'موقوف',admNotSuspended:'غير موقوف',admListingsBy:'الإعلانات حسب الحالة',admResBy:'الحجوزات حسب الحالة',admPayBy:'المدفوعات حسب الحالة',admRepBy:'البلاغات على إعلاناته',admSuspend:'إيقاف',admUnsuspend:'رفع الإيقاف',admUserNone:'لا يوجد حساب بهذا الاسم.',admUserMin:'اكتب 3 أحرف على الأقل.',admNoCounts:'لا شيء',admAuditAction:'الإجراء',admAuditTarget:'الهدف',admAuditMore:'المزيد',admAuditNone:'لا شيء مسجّل بعد.',admAuditAll:'كل الإجراءات',admAct_user_suspend:'إيقاف حساب',admAct_user_unsuspend:'رفع إيقاف',admAct_company_verify:'توثيق شركة',admAct_company_unverify:'إزالة الشارة',admAct_listing_restore:'إعادة إعلان',admAct_listing_delete:'حذف إعلان',admAct_listing_review_clear:'إزالة تنبيه صورة',admAct_payment_refunded:'تسجيل استرداد',admAct_payment_retry:'إعادة محاولة دفع',admAct_listing_publish:'نشر إعلان دون رسمه',admPending:'بانتظار الدفع',admPendingWhy:'يُنشر دون رسمه، ويُسجَّل السبب.',admPendingNone:'لا يوجد إعلان بانتظار الدفع.',admPublish:'نشر',trustSince:'على Forsale منذ',trustConfirmed:'مؤكدة',trustReleased:'ملغاة أو منتهية',photoViewer:'عارض الصور',propDetails:'تفاصيل العقار',removeIt:'إزالة',saveBtn:'حفظ',voice:'الصوت',voiceSearch:'بحث صوتي',savedSearchOk:'تم حفظ البحث ✔',upTo150:'حتى 150 π',upTo300:'حتى 300 π',upTo800:'حتى 800 π',n1:'العقارات',n2:'لماذا Forsale',n3:'اسأل مروان',login:'اربط محفظة Pi',eyebrow:'سوق العقارات العالمي',h1:'اعثر على مكانك في <em>أي مكان</em> بالعالم.',sub:'منازل وفلل ومساحات تجارية من حول العالم، احجز وادفع بعملة Pi.',where:'ابحث عن عقار',wph:'مدينة أو كلمة بحث',type:'النوع',any:'كل الأنواع',apt:'شقة',villa:'فيلا',com:'تجاري',land:'أرض',budget:'الميزانية',anyp:'أي سعر',search:'بحث',s1:'ادفع بـ Pi',s2:'مستشار عقاري',s3:'لغتان',feat:'عقارات مميزة',featp:'عقارات تجريبية، والعقارات الحقيقية قريبًا.',all:'الكل',why:'مصمم لسوق بلا حدود',f1t:'ادفع بعملة Pi',f1:'سدّد المشتريات ورسوم الإدراج بـ Pi، بسرعة وبدون حدود أو وسطاء بنكيين.',f2t:'مروان، مستشارك الذكي',f2:'صف منزل أحلامك بأي لغة واحصل على الترشيحات فورًا.',f3t:'إعلانات من حسابات Pi',f3:'كل إعلان يُنشر من حساب Pi مسجّل الدخول، فتعرف دائمًا من نشره.',aiE:'تعرّف على مروان',aiH:'قل لمروان ما تحلم به، وهو يجده لك.',aiP:'اسأل بلغتك: الميزانية، المدينة، الطراز. المستشار يقارن العقارات ويشرح لك الفروقات.',aiph:'صف منزل أحلامك',send:'إرسال',t1:'الرئيسية',n4:'بيع',mine:'إعلاناتي',myres:'حجوزاتي',addl:'أضف إعلانًا',st_pending:'بانتظار الدفع',st_active:'منشور',st_hidden:'مخفي',st_sold:'مباع',act_edit:'تعديل',act_hide:'إخفاء',act_show:'إظهار',act_sold:'تم البيع',act_del:'حذف',act_pay:'ادفع للنشر',act_view:'عرض',confirmDel:'حذف هذا الإعلان؟',resCount:'حجوزات',resCount1:'حجز',noRes:'لا حجوزات بعد',noMine:'ليس لديك إعلانات بعد.',noMyRes:'ليس لديك حجوزات.',sD:'الوصف (اختياري)',sPh:'الصور (حتى 10)',addPh:'+ أضف صورًا',uploading:'جارٍ الرفع…',photoFail:'فشل رفع الصورة',saveCh:'حفظ التعديلات',edTitle:'تعديل الإعلان',saved2:'تم الحفظ ✔',bedsAny:'أي عدد غرف',novoice:'الإدخال الصوتي غير مدعوم هنا',reservedOk:'تم الحجز ✔ سيرى البائع حجزك.',ownRes:'لا يمكنك حجز إعلانك.',dbsellp:'أضف عقارك بالصور. تدفع رسم إدراج 1 π عند النشر.',cover:'اضغط على صورة لتصبح الغلاف',dbOff:'هذا يحتاج إعداد قاعدة البيانات.',loadFail:'تعذّر التحميل. حاول مرة أخرى.',noneDb:'لا توجد عقارات معروضة في هذه المنطقة بعد.',noPins:'لا توجد إعلانات بنقطة على الخريطة في هذا العرض.',skip:'تخطَّ إلى المحتوى',newchat:'محادثة جديدة',newok:'بدأنا محادثة جديدة',showAll:'عرض الكل',more:'المزيد',sort:'ترتيب',listV:'قائمة',mapV:'خريطة',mapHint:'اضغط على الدبوس لفتح الإعلان',sortF:'المميّزة',sortA:'السعر: الأقل أولًا',sortD:'السعر: الأعلى أولًا',sortM:'الأكبر مساحة',signout:'تسجيل الخروج',signedout:'تم تسجيل الخروج',cancelB:'إلغاء',saveSearch:'احفظ هذا البحث',savedSearchAgain:'هذا البحث محفوظ بالفعل',saveSearchFull:'يمكنك الاحتفاظ بعشرة بحوث محفوظة كحد أقصى',saveSearchBad:'لا يمكن حفظ هذا البحث',saveSearchEmpty:'اختر عامل تصفية أولًا',alerts:'التنبيهات',alertsTitle:'تنبيهاتك',alertsEmpty:'لا بحوث محفوظة بعد. احفظ بحثًا من شريط التصفية وستظهر الإعلانات الجديدة هنا.',alertsNew:'جديد منذ آخر اطلاع',alertsNoneNew:'لا جديد',alertsOpen:'عرض',alertsDelete:'حذف هذا البحث المحفوظ',alertsDeleted:'تم حذف البحث المحفوظ',alertsArea:'منطقة الخريطة',alertsAny:'كل العقارات',alertsLoading:'جارٍ التحقق…',geoTitle:'الموقع على الخريطة',geoSet:'تم تحديد الموقع',geoClear:'إزالة الدبوس',geoOpt:'اختياري. اضغط على الخريطة لتحديد الدبوس. يرى المشترون الموقع مقرّبًا إلى نحو 100 متر، وترى أنت الموقع الدقيق.',geoFail:'تعذّر تحميل الخريطة. يمكنك النشر بلا دبوس.',mapFail:'تعذّر تحميل الخريطة.',expBtn:'تصدير بياناتي',expOk:'تم تنزيل التصدير ✔',expErr:'تعذّر التصدير. حاول مرة أخرى.',delBtn:'حذف حسابي',delTitle:'حذف حسابك',delSub:'لا يمكن التراجع عن هذا، ولن يستطيع الحساب تسجيل الدخول مرة أخرى.',delL1:'يُزال اسم المستخدم واسم الشركة.',delL2:'تُحذف إعلاناتك وتُزال صورها من التخزين.',delL3:'تُستبدل رسائلك التي كتبتها بعلامة حذف ثابتة بين قوسين معقوفين، يراها الطرف الآخر بالشكل نفسه، وتبقى سجلات دفعك دون اسمك.',delPh:'اكتب اسم المستخدم للتأكيد',delGo:'احذف حسابي',delNeed:'اكتب اسم المستخدم كما هو تمامًا للتأكيد.',delBlocked:'لديك حجز جارٍ أو دفعة قيد التسوية، فلا يمكن حذف الحساب الآن.',delFail:'تعذّر حذف الحساب. حاول مرة أخرى.',delOk:'تم حذف حسابك',delBusy:'جارٍ الحذف…',privacy:'الخصوصية',terms:'الشروط',builtOn:'مبني على شبكة Pi',resFee:'رسم الحجز:',resNote:'يُدفع بـ Pi · والسعر النهائي يُتفق عليه مع البائع',resClosed:'الحجز متوقف مؤقتًا.',resClosedNote:'لا يمكن دفع حجز جديد الآن. الحجز الذي أتممته يعمل كما هو، بما في ذلك مراسلة بائعه.',msgSeller:'راسل البائع',slow:'مروان يستغرق وقتًا طويلًا. حاول مرة أخرى.',askm:'اسأل مروان',askph:'اسأل عن هذا العقار',askhi:'أهلًا، أنا مروان. اسألني عن هذا العقار.',takeIntro:'احصل على رأي مروان السريع والمتوازن في هذا العقار.',takeBtn:'اعرف رأي مروان',thinking:'مروان يفكّر…',loading:'جارٍ التحميل…',advisor:'مستشار ذكي',disc:'قد يخطئ الذكاء الاصطناعي.',q1:'لمن يناسب هذا العقار؟',q2:'ما الإيجابيات والسلبيات؟',q3:'قارنه بالعقارات الأخرى',about:'عن العقار',feats:'المميزات',locn:'الموقع',mapsoon:'الخريطة التفاعلية قريبًا',seller:'المُعلِن',sowner:'مالك تجريبي',noSeller:'اسم البائع غير ظاهر',noPhotos:'لا توجد صور للإعلان بعد. الصورة توضيحية فقط.',noDescription:'لم يُضَف وصف للإعلان.',noPoint:'لم تُحدَّد نقطة على الخريطة.',similar:'عقارات مشابهة',share:'مشاركة',copied:'تم نسخ الرابط',contact:'تواصل مع المالك',ph_ext:'الواجهة',ph_liv:'غرفة المعيشة',ph_kit:'المطبخ',ph_bed:'غرفة النوم',ph_bat:'الحمام',ph_view:'الإطلالة',ph_lobby:'المدخل',ph_aer:'منظر علوي',illus:'صور توضيحية لإعلان تجريبي',noteS:'إعلان تجريبي: الصور والتفاصيل توضيحية.',back:'رجوع',guest:'زائر',conn:'محفظتك مرتبطة بـ Pi',notconn:'محفظتك غير مرتبطة',saved:'العقارات المحفوظة',sell:'بِع عقارك',lang:'اللغة',theme:'المظهر',signin:'اربط محفظة Pi',close:'إغلاق',sellp:'ادفع رسوم إدراج 1 π للنشر. تجريبي: يظهر إعلانك حتى تحدّث الصفحة.',sT:'العنوان',sC:'المدينة، الدولة',sP:'السعر بـ π',sB:'غرف',sBa:'حمامات',sA:'المساحة م²',sGo:'ادفع 1 π وانشر',errF:'اكتب العنوان والمدينة والسعر.',pub:'تم نشر الإعلان ✔',soon:'العروض قريبًا.',demoBuy:'إعلان تجريبي — الحجز غير متاح.',sampleBtn:'إعلان تجريبي',sampleBuy:'هذا إعلان تجريبي فلا يمكن حجزه. الإعلانات الحقيقية قريبًا.',sampleNote:'إعلان توضيحي. الحجز يفتح مع الإعلانات الحقيقية.',sampleTag:'تجريبي',t2:'استكشف',t3:'مروان',t4:'المفضلة',t5:'حسابي',nosaved:'لا توجد عقارات محفوظة — اضغط ♥ على أي عقار.',hi:'أهلًا! أنا مروان، مستشارك في Forsale. ما نوع المكان الذي تبحث عنه؟',s_1:'فيلا على البحر',s_2:'أفضل سعر للمتر',s_3:'أرخص شقة',beds:'غرف',baths:'حمامات',area:'م²',buy:'احجز بـ Pi',offer:'قدّم عرضًا',none:'لا توجد نتائج.',login1:'اتصل بـ Pi أولًا (افتح من متصفح Pi)',ok:'تمت العملية ✔',cancel:'أُلغيت العملية',payRefused:'لم يقبل الخادم هذه الدفعة.',payNoNet:'تعذّر الوصول إلى الخادم، فأُلغيت الدفعة.',payFinishing:'تم استلام الدفعة، ونُكملها الآن. وإن أغلقت الصفحة فستكتمل من تلقاء نفسها.',err:'حدث خطأ',report:'الإبلاغ عن هذا الإعلان',rptTitle:'ما سبب الإبلاغ؟',rptSpam:'محتوى مزعج',rptScam:'احتيال',rptWrong:'معلومات غير صحيحة',rptOff:'محتوى مسيء',rptOther:'سبب آخر',rptCancel:'إغلاق',rptThanks:'شكرًا، سنراجع البلاغ',rptOwn:'لا يمكنك الإبلاغ عن إعلانك',demoTitle:'تجربة: تصفّح باسم',demoBuyer:'ادخل كمشترٍ',demoSeller:'ادخل كبائع',demoCompany:'ادخل كشركة',demoNote:'تجربة على نسخة المعاينة فقط. بدون تسجيل Pi وبدون مدفوعات، وبيانات تجريبية.',demoOff:'تعذّر بدء التجربة.',demoPay:'دفع تجريبي: لا يخرج شيء من محفظتك في هذه المعاينة.',demoPayNote:'للمعاينة فقط. لا يتم استدعاء Pi ولا تتحرّك أي عملة Pi.',roleTitle:'كيف ستستخدم Forsale؟',roleSub:'اختر الآن، ويمكنك تغييره لاحقًا من حسابك.',roleBuyer:'أريد الشراء',roleBuyerD:'احفظ العقارات، احجز بـ Pi، وتابع طلباتك.',roleSeller:'أبيع عقارًا',roleSellerD:'أضف عقارك ورُدّ على طلبات الحجز عليه.',roleCompany:'شركة عقارات',roleCompanyD:'فريق ينشر عدة عقارات باسم واحد.',roleCoName:'اسم الشركة',roleCoPh:'مثال: نايل للعقارات',roleGo:'متابعة',roleNeedName:'اكتب اسم الشركة (2 إلى 120 حرفًا).',roleSaved:'تم حفظ الدور ✔',roleSavedErr:'تعذّر حفظ الدور.',roleLabel:'الدور',roleChange:'تغيير الدور',rolePick:'اختر دورًا',rBuyer:'مشترٍ',rSeller:'بائع',rCompany:'شركة',dash:'لوحة التحكم',dashBuyer:'لوحة المشتري',dashSeller:'لوحة البائع',dashCompany:'لوحة الشركة',stats:'نظرة سريعة',savedHomes:'العقارات المحفوظة',savedSearch:'عمليات البحث المحفوظة',savedSoon:'البحث المحفوظ يأتي مع النسخة الثانية من البحث.',myReq:'طلباتي',noReq:'لا طلبات بعد.',reqCount:'طلبات',reqCount1:'طلب',buyerEmpty:'لم تحجز شيئًا بعد.',savedEmpty:'لا عقارات محفوظة — اضغط ♥ على أي عقار.',waiting:'بانتظارك',wNeedsPay:'بانتظار الدفع',wNewReq:'حجوزات تحتاج ردًا',wNewReq1:'حجز يحتاج ردًا',allClear:'لا شيء بانتظارك.',team:'الفريق',teamAdd:'أضف عضوًا',teamPh:'اسم المستخدم في Pi',teamAddBtn:'إضافة',teamAdded:'تمت الإضافة ✔',teamRemoved:'تمت الإزالة',noTeam:'لا أعضاء بعد — أنت تنشر وحدك.',teamSelf:'أنت الشركة.',teamUnknown:'هذا المستخدم لم يسجل الدخول إلى Forsale بعد.',postedBy:'نشره',posts:'إعلانات نشَرها',posts1:'إعلان نشَره',mOwner:'المالك',mMember:'عضو',coListings:'إعلانات الشركة',coRequests:'الطلبات على إعلانات الشركة',coNone:'لا إعلانات بعد. أضف الأول.',viewListing:'عرض',reqOn:'في',changeRoleWarn:'شركة لديها إعلانات أو فريق لا يمكنها تغيير دورها.',admTitle:'الإدارة: توثيق الشركات',admSub:'مالك المنصّة وحده يوثّق الشركة، لا الشركة نفسها. الشارة تعني أن هوية الشركة ومستنداتها روجعت في التاريخ المذكور، وليست ضمانًا لأي إعلان.',admVerify:'توثيق',admUnverify:'إلغاء التوثيق',admVerified:'موثّقة',admNot:'غير موثّقة',admConfirm:'تأكيد',admCancel:'إلغاء',admNotePh:'ما الذي روجع (5 إلى 500 حرف)',admNoteNeed:'اكتب ما تمت مراجعته أولًا.',admDone:'تم الحفظ \u2714',admNone:'لا شركات بعد.',admNoMig:'أعمدة التوثيق غير موجودة في قاعدة البيانات بعد.',coVerified:'شركة موثّقة',coUnverified:'شركة غير موثّقة',coBadgeOn:'روجعت المستندات في',coExplain:'هذه الشارة تعني أن هوية الشركة ومستنداتها روجعت في التاريخ المذكور، وليست ضمانًا لأي إعلان.',coRenameWarn:'تغيير اسم الشركة يُلغي التوثيق: الشارة تخصّ الاسم الذي روجع.',coYourStatus:'شركتك',coContactSoon:'بيانات التواصل قيد الإضافة.',st_reserved:'محجوز',st_confirmed:'مؤكَّد',st_expired:'منتهٍ',resExpires:'محجوز حتى',resRefundPending:'جارٍ ردّ مبلغ Pi يدويًا. ألغى البائع هذا الحجز.',resConfirm:'تأكيد البيع',resRelease:'إلغاء الحجز',resConfirmAsk:'تأكيد البيع؟ يصبح الإعلان مباعًا ويحتفظ المشتري بالعقار.',resReleaseAsk:'إلغاء هذا الحجز؟ يعود العقار للسوق ويجب ردّ مبلغ Pi للمشتري.',refundPolicy:'إذا ألغى البائع الحجز أو لم يرد خلال مدة الحجز، يُردّ مبلغ Pi يدويًا. رسم الحجز ليس جزءًا من الثمن.',availOnly:'المتاح فقط',availAll:'كل العقارات',reservedTag:'محجوز',resGone:'سحب المالك هذا الإعلان',resGoneNote:'سجل حجزك محفوظ، وتبقى المحادثة مفتوحة.',msgTitle:'الرسائل',msgPh:'اكتب رسالة',msgSend:'إرسال',msgClosed:'أُغلقت هذه المحادثة: انتهى الحجز منذ أكثر من 30 يومًا.',msgNone:'لا رسائل بعد. ابدأ بالتحية.',msgOpen:'مراسلة',msgUnread:'جديد',admFlagged:'إعلانات مُبلَّغ عنها',admReview:'صور تحتاج مراجعة',admReviewWhy:'هذه الصورة رُفعت أيضًا من حساب آخر',admReviewNone:'لا شيء ينتظر المراجعة.',admClear:'إزالة العلامة',admClearNeed:'اكتب ما تحققت منه أولًا.',admPayments:'مبالغ بانتظار إجراء',admOverview:'النشاط',admFunnel:'المسار (أعداد يومية)',admFunnelNone:'لا أحداث مسجلة بعد.',ev_view:'مشاهدات',ev_search:'عمليات بحث',ev_ask_marwan:'أسئلة لمروان',ev_reserve_start:'حجوزات بدأت',ev_reserve_paid:'حجوزات مدفوعة',ev_listing_create:'إعلانات أُنشئت',ev_listing_paid:'إعلانات مدفوعة',ev_share:'مشاركات',admRestore:'إعادة النشر',admDelete:'حذف الإعلان',admRefunded:'تم ردّ المبلغ',admRetry:'إعادة تطبيق الأثر',admA2U:'استرداد من محفظة التطبيق',admNoFlagged:'لا إعلانات مُبلَّغ عنها.',admNoPayments:'لا شيء بانتظار إجراء.',admAsk:'تأكيد؟',admReports:'بلاغات',admAmount:'المبلغ',admNothing:'لا يوجد سجل بعد.'}};
const ST={get(k,d){try{const v=localStorage.getItem(k);return v===null?d:v}catch(e){return d}},set(k,v){try{localStorage.setItem(k,v)}catch(e){}},del(k){try{localStorage.removeItem(k)}catch(e){}}};
let lang=ST.get('fs-lang',(navigator.language||'').toLowerCase().startsWith('ar')?'ar':'en'),cat='',user=null,onlyFav=false,sortBy='feat';
// Server-side search state (SPEC B T5): the cursor the last page handed back, and whether another page exists.
// The list is read a page at a time from /api/listings, which filters, sorts and pages with a keyset cursor.
let srv={next:null,more:false,busy:false,query:null,request:0},savedText=null;
const chat={main:[],ask:[]}; // conversation memory sent to Marwan (kept in memory only, never stored)
const favs=new Set((()=>{try{return JSON.parse(ST.get('fs-fav','[]')).map(String)}catch(e){return []}})());
const findL=id=>L.find(v=>String(v.id)===String(id));
const isFav=x=>favs.has(String(x.id));
const saveFavs=()=>ST.set('fs-fav',JSON.stringify([...favs]));
const L=[],SAMPLES=[
{id:1,pal:0,ty:'apt',t:{en:'Skyline Penthouse',ar:'بنتهاوس سكاي لاين'},c:{en:'New York, USA',ar:'نيويورك، أمريكا'},p:650,b:4,ba:4,lat:40.7484,lng:-73.9857,a:310,photos:["https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205487536-ec9838190ee0.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205489145-6143ddc1dbcc.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205489726-e7dd8661b528.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205490333-30cd7cfe2823.jpg"]},
{id:2,pal:1,ty:'villa',t:{en:'Oceanfront Villa',ar:'فيلا على المحيط'},c:{en:'Dubai, UAE',ar:'دبي، الإمارات'},p:480,b:6,ba:7,lat:25.1124,lng:55.139,a:620,photos:["https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205490917-db0ff2256e33.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205492037-716e268e9bc7.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205493149-3473240a185b.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205494241-a4844eb8a9d3.jpg"]},
{id:3,pal:3,ty:'apt',t:{en:'Nile View Residence',ar:'سكن بإطلالة على النيل'},c:{en:'Cairo, Egypt',ar:'القاهرة، مصر'},p:120,b:3,ba:2,lat:30.0444,lng:31.2357,a:180,photos:["https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205495290-32fcfed5c89c.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205495957-b36df5eddc73.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205496666-b08d1ec8f1e9.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205497423-72886dd491d8.jpg"]},
{id:4,pal:2,ty:'apt',t:{en:'Modern Loft',ar:'لوفت عصري'},c:{en:'Berlin, Germany',ar:'برلين، ألمانيا'},p:250,b:2,ba:2,lat:52.52,lng:13.405,a:105,photos:["https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205498004-4573277f1719.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205499082-7bb3094ae61c.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205500213-4902e8d5e928.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205501247-871d60b4e509.jpg"]},
{id:5,pal:4,ty:'com',t:{en:'City Centre Office Floor',ar:'طابق مكتبي بوسط المدينة'},c:{en:'London, UK',ar:'لندن، بريطانيا'},p:720,b:0,ba:3,lat:51.5074,lng:-0.1278,a:540,photos:["https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205501998-71d4106920bc.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205502676-ae1b187763c2.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205503257-72559335edde.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205503826-7e4b269f3f03.jpg"]},
{id:6,pal:5,ty:'land',t:{en:'Bosphorus Land Plot',ar:'قطعة أرض على البوسفور'},c:{en:'Istanbul, Türkiye',ar:'إسطنبول، تركيا'},p:90,b:0,ba:0,lat:41.085,lng:29.05,a:1200,photos:["https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205504451-8b0bb59ae6c8.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205505361-11af78980120.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205507083-27cbd0ed13d9.jpg", "https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech/listing-photos/demo_seller/1797205508161-4e999e50aa16.jpg"]}];

/* architectural scenes (SVG) */
const PAL=[['#FFF3E8','#FFFBF6','#FFFFFF','#FFD9BD'],['#FFEBD8','#FFF7EE','#FFFFFF','#FF9A4D'],['#FFE4CC','#FFF1E2','#FFFDF9','#FFB070'],['#F3F5F7','#FFFFFF','#FFF6EC','#FFC9A0'],['#FFEFE0','#FFFAF4','#FFFFFF','#FF8A3D'],['#FFF0D6','#FFFBF1','#FFFFFF','#FFD2AE'],['#FFF1E2','#FFFAF4','#FFFFFF','#FFD9BD'],['#04121a','#0e4a52','#d98b3a','#06242a']];
const rnd=s=>()=>(s=s*16807%2147483647)/2147483647;
const seedOf=l=>{const v=l&&typeof l==='object'?l.id:l;if(typeof v==='number')return v;let h=7;for(const ch of String(v))h=(h*31+ch.charCodeAt(0))%100000;return h||1};
function scene(l,w=400,h=260,uid=''){
 const r=rnd(seedOf(l)*131+7),[a,b,c]=PAL[l.pal],d=PAL[l.pal][3],back=l.pal===7?'#12454e':'#ffffff',g='g'+String(l.id).replace(/\W/g,'')+uid;
 let s=`<defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".65" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#${g})"/><circle cx="${w*.7}" cy="${h*.52}" r="${h*.14}" fill="${l.pal===7?c:'#ffb02e'}" opacity=".95"/>`;
 const base=h*.8;
 if(l.ty==='villa'){
  s+=`<rect y="${base}" width="${w}" height="${h-base}" fill="#FFE1C7" opacity=".95"/><rect x="${w*.12}" y="${base-78}" width="${w*.5}" height="78" fill="#fdfbf6"/><rect x="${w*.08}" y="${base-96}" width="${w*.58}" height="18" fill="#E55B00"/><rect x="${w*.2}" y="${base-62}" width="${w*.34}" height="50" fill="#ffd98a" opacity=".92"/><rect x="${w*.37}" y="${base-62}" width="3" height="50" fill="#E55B00"/><rect x="${w*.62}" y="${base-52}" width="${w*.18}" height="52" fill="#e8e1d0"/><rect x="${w*.62}" y="${base-60}" width="${w*.2}" height="8" fill="#E55B00"/>`;
  [.86,.93].forEach((x,i)=>s+=`<rect x="${w*x}" y="${base-70+i*12}" width="4" height="${70-i*12}" fill="#a9784a"/><ellipse cx="${w*x+2}" cy="${base-72+i*12}" rx="22" ry="9" fill="#86cfa6"/>`);
 }else if(l.ty==='land'){
  s+=`<path d="M0 ${h*.78}Q${w*.25} ${h*.55} ${w*.5} ${h*.72}T${w} ${h*.62}V${h}H0Z" fill="#bfeacf" opacity=".95"/><path d="M0 ${h*.88}Q${w*.3} ${h*.7} ${w*.62} ${h*.84}T${w} ${h*.78}V${h}H0Z" fill="#86cfa6"/><path d="M${w*.25} ${h*.9}L${w*.45} ${h*.78}L${w*.7} ${h*.9}" stroke="${c}" stroke-width="2" fill="none" stroke-dasharray="6 5"/>`;
 }else{
  const n=l.ty==='com'?9:7;
  for(let L2=0;L2<2;L2++)for(let i=0;i<n;i++){
   const bw=w/n*(L2?.82:1),x=i*w/n+(L2?6:0),bh=(L2?60:90)+r()*(L2?80:120);
   s+=`<rect x="${x}" y="${base-bh}" width="${bw}" height="${bh+h}" fill="${L2?d:back}" opacity="${L2?.96:.7}"/>`;
   if(L2)for(let k=0;k<bh/16;k++)if(r()>.45)s+=`<rect x="${x+bw*.2}" y="${base-bh+8+k*16}" width="${bw*.2}" height="6" fill="#ffd98a" opacity=".8"/><rect x="${x+bw*.6}" y="${base-bh+8+k*16}" width="${bw*.2}" height="6" fill="#ffd98a" opacity=".55"/>`;
  }
 }
 return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">${s}</svg>`;
}
function hero(){$('heroBg').setAttribute('viewBox','0 0 1400 700');
 if(theme==='dark'){$('heroBg').setAttribute('preserveAspectRatio','xMidYMid slice');$('heroBg').innerHTML=scene({id:9,pal:7,ty:'com'},1400,700,'h').replace(/<\/?svg[^>]*>/g,'');return}
 $('heroBg').setAttribute('preserveAspectRatio','xMaxYMin slice');
 $('heroBg').innerHTML=`<defs><linearGradient id="hl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF1E2"/><stop offset="1" stop-color="#fff"/></linearGradient></defs><rect width="1400" height="700" fill="url(#hl)"/>`}
let theme;try{theme=localStorage.getItem('fs-theme2')}catch(e){}
theme=theme||'light';
function setTheme(t){theme=t;document.documentElement.dataset.theme=t;$('theme').textContent=t==='dark'?'☀️':'🌙';document.querySelector('meta[name=theme-color]').content=t==='dark'?'#07171B':'#ffffff';try{localStorage.setItem('fs-theme2',t)}catch(e){}hero()}
$('theme').onclick=()=>setTheme(theme==='dark'?'light':'dark');

const T=k=>I[lang][k];
// The Pi memo is shown in the payer's own wallet history, so it follows the page's language rather than the code's.
const payMemo=(kind,extra)=>lang==='ar'?(kind==='fee'?'رسم إدراج عقار':'حجز: '+String(extra||'')):(kind==='fee'?'Listing fee':'Reservation: '+String(extra||''));
function applyLang(){
 const d=document.documentElement;d.lang=lang;d.dir=lang==='ar'?'rtl':'ltr';
 if(typeof syncSaveButton==='function')syncSaveButton();
 document.querySelectorAll('[data-i]').forEach(e=>e.innerHTML=T(e.dataset.i));
 document.querySelectorAll('[data-ph]').forEach(e=>e.placeholder=T(e.dataset.ph));
 document.querySelectorAll('[data-al]').forEach(e=>e.setAttribute('aria-label',T(e.dataset.al)));
 $('lang').innerHTML=lang==='ar'?'<span class="lf">English</span><span class="ls">EN</span>':'<span class="lf">العربية</span><span class="ls">ع</span>';
 if(user)$('login').textContent='@'+user.username;
 $('vList').textContent=T('listV');$('vMap').textContent=T('mapV');
 $('chips').innerHTML=[['',T('all')],['villa',T('villa')],['apt',T('apt')],['com',T('com')],['land',T('land')]].map(([k,v])=>`<button class="chip ${cat===k?'on':''}" data-k="${k}">${v}</button>`).join('');
 {const bv=$('bedsF').value||'0';$('bedsF').innerHTML=[0,1,2,3,4].map(n=>`<option value="${n}">${n?n+'+ '+T('beds'):T('bedsAny')}</option>`).join('');$('bedsF').value=bv}
 $('sug').innerHTML=[1,2,3].map(n=>`<button>${T('s_'+n)}</button>`).join('');
 chat.main=[];$('log').innerHTML=`<div class="m a">${T('hi')}</div>`;
 render();if(window.curPg)showPg(window.curPg);
}
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Latin words inside an Arabic sentence keep their own punctuation: each Latin run is isolated, so a full stop
// after it cannot jump to the other end of the line. Lines then take their direction from their own first letter.
const bdi=s=>s.replace(/[A-Za-z][A-Za-z0-9 .,:'’"()%\/+-]*[A-Za-z0-9.%!?:]/g,m=>'<bdi>'+m+'</bdi>');
const fmtAI=t=>bdi(esc(t)).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/(^|\n)\s*[-*•]\s+/g,'$1• ').replace(/\n/g,'<br>');
const CFG={reserve:5,fee:1,db:false,samples:false,contact:'',demo:false,reservations_open:true};
const A={token:null};
async function api(path,o={}){const h={...(o.headers||{})};if(A.token)h.Authorization='Bearer '+A.token;if(o.body!==undefined&&!(o.body instanceof Blob)){h['Content-Type']='application/json'}
 const r=await fetch(path,{method:o.method||'GET',headers:h,body:o.body===undefined?undefined:(o.body instanceof Blob?o.body:JSON.stringify(o.body))});let d=null;try{d=await r.json()}catch(e){}
 if(r.status===401&&A.token&&!o._retry&&typeof connect==='function'){await connect(true);if(A.token)return api(path,{...o,_retry:1})}
 if(!r.ok){const e=new Error((d&&d.error)||T('err'));e.status=r.status;throw e}return d}
const piReady=(async()=>{let c={};try{c=await (await fetch('/api/config')).json()}catch(e){}
 for(let i=0;i<100&&!window.Pi;i++)await new Promise(r=>setTimeout(r,50)); // the Pi SDK loads with defer
 try{if(window.Pi)await Promise.race([Promise.resolve(Pi.init({version:'2.0'})),new Promise(r=>setTimeout(r,4000))])}catch(e){} // sandbox is detected automatically; PI_SANDBOX only affects the server
 return c})();
const fromDb=r=>({id:r.id,pal:seedOf(r.id)%6,lat:r.lat==null?null:+r.lat,lng:r.lng==null?null:+r.lng,ty:r.type,t:{en:r.title,ar:r.title},c:{en:r.city,ar:r.city},p:r.price_pi,b:r.beds,ba:r.baths,a:r.area,desc:r.description||'',am:r.amenities||[],photos:r.photos||[],seller:r.seller||'',sellerCompany:r.seller_company||null,trust:r.seller_trust||null,status:r.status||'active',db:true});
// The filters the search bar and the toolbar describe, as a query string the server understands. Every value is
// sent as-is and parameterised on the server; nothing here builds SQL.
const SORTS={feat:'newest',pa:'price_asc',pd:'price_desc',ar:'newest'};
function textFilters(){
 const q=$('q').value.trim();return savedText&&savedText.value===q?{...savedText.filters}:q?{q}:{};
}
function searchQS(){
 const p=new URLSearchParams(textFilters());
 const t=$('t').value||cat; if(t)p.set('type',t);
 const max=+$('p').value; if(max)p.set('max_price',String(max));
 const beds=+$('bedsF').value||0; if(beds)p.set('beds',String(beds));
 if($('availF')&&$('availF').checked)p.set('available','1');
 p.set('sort',SORTS[sortBy]||'newest'); p.set('limit','20');
 return p;
}
/* A filtered search is a link: the toolbar's filter set is the hash #s?q=...&type=..., written on change and read on
   load and hashchange. The names and values are the ones searchQS() already sends; #p, #dash and #admin keep theirs. */
const URL_FILTERS=['q','city','type','max_price','beds','available','sort'];
function filtersFromHash(h){
 const m=/^#s\?(.*)$/.exec(String(h||''));
 if(!m)return null;
 const p=new URLSearchParams(m[1]),f={};
 for(const k of URL_FILTERS){const v=String(p.get(k)||'').trim();if(v)f[k]=v}
 return f;
}
// 'area' is the page's own order: the request still asks for newest, and the address says what the list shows.
const URL_SORTS={feat:'newest',pa:'price_asc',pd:'price_desc',ar:'area'};
// The filter set the controls describe, as a hash; empty when nothing is filtered.
function filterHash(){
 const f=currentFilters();if($('availF')&&$('availF').checked)f.available='1';
 const srt=URL_SORTS[sortBy]||'newest';if(srt==='newest')delete f.sort;else f.sort=srt;
 const p=new URLSearchParams();
 for(const k of URL_FILTERS){const v=f[k];if(v!=null&&v!=='')p.set(k,String(v))}
 const qs=p.toString();return qs?'#s?'+qs:'';
}
// The address is the search's only while it holds a filter set or nothing; a listing, the dashboard or the console in
// it is somebody else's and is left alone.
let hashApplied=null;
// One write after the typing pauses: Safari stops honouring replaceState after about 100 calls in 30 seconds.
let hashTimer=null;
function queueFilterHash(){clearTimeout(hashTimer);hashTimer=setTimeout(syncFilterHash,500)}
function syncFilterHash(){
 if(!CFG.db)return;
 if(location.hash&&!/^#s\?/.test(location.hash))return;
 const h=filterHash();if(h===location.hash)return;
 hashApplied=h||null;
 try{history.replaceState(null,'',location.pathname+location.search+h)}catch(e){}
}
// Only preview configuration may add fixtures. A failed read and an empty public catalogue stay distinct.
async function reloadListings(){
 if(!CFG.db)return;
 syncFilterHash();
 track('search');
 const query=searchQS().toString(),request=++srv.request;
 try{const d=await api('/api/listings?'+query),real=(d&&d.listings||[]).map(fromDb);
  if(request!==srv.request)return;
  srv.ready=true;srv.query=query;srv.next=(d&&d.next)||null;srv.more=!!srv.next;
  if($('listNote'))$('listNote').hidden=true;L.length=0;L.push(...real);if(CFG.samples)L.push(...SAMPLES);
  render();if(!window.curPg)route();
 }catch(e){if(request!==srv.request)return;srv.next=null;srv.more=false;try{console.error('listings load failed:',e&&e.message)}catch(_){}if($('listNote'))$('listNote').hidden=false;if(!L.length&&CFG.samples)L.push(...SAMPLES);render()}}
// The next page, from the cursor the server handed back. A keyset cursor is a position in the order, so a listing
// added while someone scrolls cannot make the next page repeat or skip one.
async function moreListings(){
 if(!srv.next||srv.busy)return;
 const q=searchQS(),request=srv.request;
 if(q.toString()!==srv.query)return reloadListings();
 srv.busy=true;
 try{
  q.set('cursor',srv.next);
  const d=await api('/api/listings?'+q.toString()),real=(d&&d.listings||[]).map(fromDb);
  if(request!==srv.request)return;
  srv.next=(d&&d.next)||null;srv.more=!!srv.next;
  real.forEach(r=>{if(!L.some(x=>String(x.id)===String(r.id)))L.push(r)});
  render();
 }catch(e){toast(T('loadFail'))}
 finally{srv.busy=false}
}
piReady.then(c=>{CFG.reserve=c.reserve_pi||CFG.reserve;CFG.fee=c.listing_fee_pi||CFG.fee;CFG.db=!!c.db;CFG.reservations_open=c.reservations_open!==false;CFG.samples=c.demo===true&&c.show_samples===true;CFG.contact=c.contact_email||'';CFG.demo=!!c.demo;
 if(c.prices)SAMPLES.forEach(x=>{if(c.prices[x.id]!=null)x.p=c.prices[x.id]});
 if(CFG.samples&&!L.length)L.push(...SAMPLES);
 render();if(window.curPg)showPg(window.curPg);if(CFG.db)reloadListings()});
// One numeral rule for both languages: Western digits (0-9) everywhere, so prices, areas, counts and dates
// read the same and match the Pi amounts. Arabic text keeps its words, never its Arabic-Indic digits.
const fmt2=n=>Number(n||0).toLocaleString('en-US',{maximumFractionDigits:2});
const fmt=n=>Number(n||0).toLocaleString('en-US');
const priceTag=x=>`<bdi dir="ltr">${fmt(x.p)} <span>π</span></bdi>`;
const propLabel=n=>lang==='ar'?(n===1?'عقار':n===2?'عقاران':n<=10?'عقارات':'عقارًا'):(n===1?'property':'properties');
function photoCount(x){return x.photos&&x.photos.length?x.photos.length:x.ty==='land'?3:x.ty==='com'?4:6}
function render(){
 const {q,city}=textFilters(),t=$('t').value||cat,p=+$('p').value,beds=+$('bedsF').value||0;
 const fromSearch=srv.query===searchQS().toString(),words=String(q||'').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
 const textMatch=x=>x.db&&fromSearch||((!city||[x.c.en,x.c.ar].some(c=>c.toLowerCase().includes(city.toLowerCase())))
  &&words.every(w=>[x.t.en,x.t.ar,x.c.en,x.c.ar,x.desc].join(' ').toLowerCase().includes(w)));
 let r=L.filter(x=>textMatch(x)&&(!t||x.ty===t)&&(!p||x.p<=p)&&(!beds||x.b>=beds)&&(!onlyFav||isFav(x)));
 if(sortBy==='pa')r=[...r].sort((a,b)=>a.p-b.p);else if(sortBy==='pd')r=[...r].sort((a,b)=>b.p-a.p);else if(sortBy==='ar')r=[...r].sort((a,b)=>b.a-a.a);
 const fp=$('featp');if(fp)fp.hidden=!CFG.samples||L.some(x=>x&&x.db);
 $('emptyListings').hidden=!(srv.ready&&!r.length&&!onlyFav&&!CFG.samples&&$('listNote').hidden);
 $('count').textContent=(r.length+(srv.more?'+':''))+' '+propLabel(r.length);
 const mw=$('morewrap');if(mw){mw.innerHTML=srv.more?`<button class="go" id="more">${T('more')}</button>`:'';if($('more'))$('more').onclick=moreListings}
 $('favbar').innerHTML=onlyFav?`<span>♥ ${T('saved')}</span><button id="favAll">${T('showAll')}</button>`:'';
 if($('favAll'))$('favAll').onclick=()=>{onlyFav=false;mark('home');render()};
 $('grid').innerHTML=r.map(x=>{const p0=(x.photos&&x.photos[0])||x.photo;return `<article class="card" data-id="${esc(x.id)}" tabindex="0" aria-label="${esc(x.t[lang])}"><div class="ph">${p0?`<img src="${esc(p0)}" alt="${esc(x.t[lang])}" loading="lazy" data-scene="${esc(x.id)}">`:scene(x)}${x.db?'':`<span class="badge">${esc(T('sampleTag'))}</span>`}${x.db&&x.status==='reserved'?`<span class="badge" style="top:14px">${esc(T('reservedTag'))}</span>`:''}<span class="pc">📷 ${photoCount(x)}</span><button class="heart ${isFav(x)?'on':''}" data-h="${esc(x.id)}" aria-label="${T('t4')}" aria-pressed="${isFav(x)}">♥</button></div>
 <div class="cb"><div class="price">${priceTag(x)}</div><h3>${esc(x.t[lang])}</h3><div class="loc">📍 ${esc(x.c[lang])}</div>${coBadge(x)}
 <div class="spec"><span>🛏 ${x.b} ${T('beds')}</span><span>🛁 ${x.ba}</span><span>📐 ${fmt(x.a)} ${T('area')}</span></div></div></article>`}).join('')||(onlyFav||CFG.samples?`<p>${T(onlyFav?'nosaved':'none')}</p>`:'');
 renderMap(r);
}
// The map and the list are two views of one filtered list: same query, same sort, no second data path.
let view='list';
function renderMap(r){
 const box=$('map');[...box.querySelectorAll('.pin,.maphint')].forEach(e=>e.remove());
 const placed=[];
 r.filter(x=>typeof x.lat==='number'&&typeof x.lng==='number').forEach(x=>{
  const b=document.createElement('button');b.type='button';b.className='pin';
  const px=(x.lng+180)/360*100, py=(90-x.lat)/180*100;
  b.style.left=px.toFixed(4)+'%';b.style.top=py.toFixed(4)+'%';
  // Pins that land on top of each other are stacked downward, so every one of them can be tapped.
  let nudge=0;placed.forEach(q=>{if(Math.abs(q[0]-px)<7&&Math.abs(q[1]-py)<4)nudge+=22});
  if(nudge)b.style.marginTop=nudge+'px';
  placed.push([px,py]);
  b.dir='ltr';b.textContent=fmt(x.p)+' \u03c0';
  b.setAttribute('aria-label',x.t[lang]+' \u00b7 '+fmt(x.p)+' \u03c0');
  b.onclick=()=>{location.hash='p'+x.id};
  box.appendChild(b);
 });
 const h=document.createElement('div');h.className='maphint';h.textContent=T(placed.length?'mapHint':'noPins');box.appendChild(h);
 box.hidden=view!=='map';$('grid').hidden=view==='map';
}
function setView(v){view=v;$('vList').classList.toggle('on',v==='list');$('vMap').classList.toggle('on',v==='map');render()}
$('vList').onclick=()=>setView('list');
$('vMap').onclick=()=>setView('map');
window.scene=scene;window.FS=L;
const toast=(m,ms)=>{const e=$('toast');
 // a modal dialog is in the top layer, above every z-index: the toast moves into it
 const d=document.querySelector('dialog[open]');if(d&&!d.contains(e))d.appendChild(e);else if(!d&&e.parentNode!==document.body)document.body.appendChild(e);
 e.textContent=m;e.style.display='block';clearTimeout(toast.t);toast.t=setTimeout(()=>e.style.display='none',ms||3000)};
$('lang').onclick=()=>{lang=lang==='en'?'ar':'en';ST.set('fs-lang',lang);applyLang()};
$('q').addEventListener('input',()=>{savedText=null;render();queueFilterHash()});
['t','p'].forEach(i=>$(i).addEventListener('input',()=>{render();syncFilterHash()}));
// typing filters what is loaded, instantly; Enter and Search ask the server, so the page can be paged
$('q').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();if(CFG.db)reloadListings();$('browse').scrollIntoView()}});
if($('availF'))$('availF').onchange=()=>{if(CFG.db)reloadListings();else render()};
$('sort').onchange=e=>{sortBy=e.target.value;if(CFG.db)reloadListings();else render()};
$('bedsF').onchange=()=>{if(CFG.db)reloadListings();else render()};
$('go').onclick=()=>{if(CFG.db)reloadListings();else render();$('browse').scrollIntoView()};
$('chips').onclick=e=>{if(e.target.dataset.k!==undefined){cat=e.target.dataset.k;$('t').value='';applyLang();if(CFG.db)reloadListings()}};
$('grid').onkeydown=e=>{if((e.key==='Enter'||e.key===' ')&&e.target.classList&&e.target.classList.contains('card')){e.preventDefault();window._fromCard=true;location.hash='p'+e.target.dataset.id}};
$('grid').onclick=e=>{
 const h=e.target.closest('[data-h]');if(h){e.stopPropagation();const i=h.dataset.h;favs.has(i)?favs.delete(i):favs.add(i);saveFavs();return render()}
 const c=e.target.closest('.card');if(c){window._fromCard=true;location.hash='p'+c.dataset.id}};


/* Pi Network */
// The payment routes need the session too: a payment id is not a permission, so every call that acts on one says
// who is asking.
const J=b=>({method:'POST',headers:{'Content-Type':'application/json',...(A.token?{Authorization:'Bearer '+A.token}:{})},body:JSON.stringify(b)});
// an unfinished payment blocks new ones: finish it if it reached the blockchain, otherwise cancel it
// Pi reports an unfinished payment during authenticate, before the session exists, so the call is queued and
// sent once there is a token: the cancel and complete routes now require one.
const JA=b=>{const h={'Content-Type':'application/json'};if(A.token)h.Authorization='Bearer '+A.token;return {method:'POST',headers:h,body:JSON.stringify(b)}};
const incQ=[];
const sendInc=p=>{const txid=p.transaction&&p.transaction.txid;return fetch(txid?'/api/pi/complete':'/api/pi/cancel',JA(txid?{paymentId:p.identifier,txid}:{paymentId:p.identifier}))};
const onInc=p=>{if(!A.token){incQ.push(p);return Promise.resolve()}return sendInc(p)};
const flushInc=()=>{while(incQ.length)sendInc(incQ.shift()).catch(()=>{})};
// Sign in: Pi.authenticate gives an accessToken; our server exchanges it with App Studio ONCE and answers with our own
// session + the verified identity. The uid/username that Pi.authenticate returns beside the token are ignored.
// The wallet scope is asked for beside the other two: without the recipient's consent Pi refuses an app-to-user
// refund (401 missing_scope) instead of resolving their address. A refusal falls back to the pair the app needs.
const SCOPES=['username','payments','wallet_address'],SCOPES_BASE=['username','payments'];
// Bumped when the scopes change: a session stored before this key would restore quietly and never be asked.
const SCOPE_V='wallet-1';
async function connect(silent){let st='sdk';try{if(!silent)toast('…');await piReady;if(!window.Pi)throw new Error('Pi SDK missing');st='auth';
 const race=p=>Promise.race([p,new Promise((_,no)=>setTimeout(()=>no(new Error('timeout')),60000))]);
 let a;try{a=await race(Pi.authenticate(SCOPES,onInc))}catch(e){a=await race(Pi.authenticate(SCOPES_BASE,onInc))}
 st='login';const r=await fetch('/api/login',J({accessToken:a.accessToken}));if(!r.ok){let j=null;try{j=await r.json()}catch(e){}st='login '+r.status+(j&&j.upstream?' / upstream '+j.upstream:'');throw new Error('login '+r.status)}const d=await r.json();
 if(!d||!d.sessionToken||!d.user||!d.user.uid){st='login bad reply';throw new Error('bad reply')}
 user=d.user;A.token=d.sessionToken;try{window.ForsaleToken=function(){return A.token||null}}catch(e){}ST.set('fs-auth','1');ST.set('fs-auth-v',SCOPE_V);$('login').textContent='@'+user.username;flushInc();try{if(!window.ForsaleBeaconArm)throw new Error('beacon script did not load');window.ForsaleBeaconArm()}catch(e){try{console.warn('beacon arm failed',e)}catch(_){}try{window.__beaconArmFailed=String((e&&e.message)||e);setTimeout(function(){try{toast('Health bar could not start. Reload the page.')}catch(_){}},1500)}catch(_){}}if(!silent)toast('@'+user.username);
 if(CFG.db){await loadMe();if(needRole())openRolePicker();refreshAlerts()}}catch(e){if(!silent)toast(T('login1')+' ['+st+(st==='auth'?': '+String((e&&e.message)||e).slice(0,60):'')+']')}}
$('login').onclick=()=>user?openAcc():connect(false);
function signOut(){try{flushEvents()}catch(e){}user=null;A.token=null;me={profile:null,company:null,memberships:[]};dashData={role:'seller',ls:[],rs:[],co:null};alertData={alerts:[],total:0};ST.del('fs-auth');ST.del('fs-auth-v');$('login').textContent=T('login');syncSaveButton();toast(T('signedout'));if(window.curPg)showPg(window.curPg);try{window.ForsaleBeaconDisarm&&window.ForsaleBeaconDisarm()}catch(e){}}
if(ST.get('fs-auth','')==='1')connect(ST.get('fs-auth-v','')===SCOPE_V); // returning user: restore quietly, unless the session predates the scopes we now ask for
let paying=false; // one payment at a time: a second tap while the sheet is open is the same payment, not another
function pay(amount,memo,meta,done,fail){
 if(!user)return toast(T('login1'));
 if(paying)return;
 // Preview only. The same two routes run, with the same checks and the same effect; the only thing replaced is
 // the call to Pi itself, which cannot happen outside the Pi Browser. Production never takes this branch.
 if(CFG.demo){
  paying=true;
  const pid='demo_'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
  (async()=>{try{
   await api('/api/pi/approve',{method:'POST',body:{paymentId:pid,amount,memo,metadata:meta}});
   await api('/api/pi/complete',{method:'POST',body:{paymentId:pid,txid:'demo-tx-'+pid.slice(5)}});
   toast(T('ok'));done&&done();
  }catch(e){toast(e.message||T('err'));fail&&fail()}finally{paying=false}})();
  return}
 // From here the sheet is open at Pi, and the page must never be the reason a payment is left in limbo: a refusal
 // is said out loud, cancelled at Pi, and the state is reset so the person can try again.
 paying=true;
 const release=()=>{paying=false};
 const reasonOf=r=>r.json().then(j=>String((j&&j.error)||'')).catch(()=>'');
 const cancelIt=pid=>fetch('/api/pi/cancel',J({paymentId:pid})).catch(()=>{});
 const refuse=(pid,msg)=>{toast(msg||T('payRefused'));if(pid)cancelIt(pid);release();fail&&fail()};
 try{Pi.createPayment({amount,memo,metadata:meta},{
  onReadyForServerApproval:async pid=>{
   let r;
   try{r=await fetch('/api/pi/approve',J({paymentId:pid}))}
   catch(e){return refuse(pid,T('payNoNet'))}          // no answer at all: nothing was approved
   if(!r.ok)return refuse(pid,await reasonOf(r))        // the server said no: show why, cancel, reset
  },
  // Pi already has the money here, so a failure is "we are finishing it", never "it failed". Three retries with
  // backoff, then say so plainly and let the reconciler and onIncompletePaymentFound finish the job.
  onReadyForServerCompletion:async(pid,txid)=>{
   for(let i=0;i<=3;i++){
    try{const r=await fetch('/api/pi/complete',J({paymentId:pid,txid}));if(r.ok){toast(T('ok'));release();done&&done();return}}catch(e){}
    if(i<3)await new Promise(res=>setTimeout(res,400*(i+1)));
   }
   toast(T('payFinishing'));release();fail&&fail();
  },
  // Pi found a payment this page never finished. Finish it now rather than leave it to a later visit.
  onIncompletePaymentFound:p=>{
   const pid=p&&(p.identifier||p.paymentId),txid=p&&p.transaction&&p.transaction.txid;
   if(!pid)return;
   fetch('/api/pi/complete',J({paymentId:pid,txid:txid||''})).then(r=>{if(r.ok)toast(T('ok'))}).catch(()=>{});
  },
  onCancel:()=>{toast(T('cancel'));release();fail&&fail()},
  onError:()=>{toast(T('err'));release();fail&&fail()}})}catch(e){release();toast(T('login1'))}}
window.report=id=>{
 if(!user)return toast(T('login1'));
 const R=[['spam','rptSpam'],['scam','rptScam'],['wrong_info','rptWrong'],['offensive','rptOff'],['other','rptOther']],o=document.createElement('div');
 o.style.cssText='position:fixed;inset:0;z-index:9999;background:#0009;display:grid;place-items:center;padding:20px';
 o.innerHTML=`<div role="dialog" aria-modal="true" style="background:var(--bg);color:var(--ink);border-radius:18px;padding:20px;max-width:360px;width:100%"><b style="display:block;margin-bottom:10px">${T('rptTitle')}</b>${R.map(r=>`<button class="btn" data-r="${r[0]}" style="background:var(--sec);color:var(--ink);margin:6px 0;width:100%">${T(r[1])}</button>`).join('')}<button class="btn" data-r="" style="background:none;color:var(--mut);width:100%">${T('rptCancel')}</button></div>`;
 o.onclick=async e=>{const b=e.target.closest('button'),bg=e.target===o;if(!b&&!bg)return;const r=b?b.dataset.r:'';o.remove();if(!r)return;
  try{await api('/api/report',{method:'POST',body:{listing_id:id,reason:r}});toast(T('rptThanks'))}catch(er){toast(er.status===400?T('rptOwn'):T('err'))}};
 document.body.appendChild(o)};
window.buy=id=>{const x=findL(id);if(!x)return;if(x.demo)return toast(T('demoBuy'));if(!x.db)return toast(T('sampleBuy'));if(x.db&&user&&x.seller===user.username)return toast(T('ownRes'));
 track('reserve_start',id);
 pay(CFG.reserve,payMemo('reserve',x.t[lang]||x.t.en),{type:'reserve',listingId:String(id)},()=>{toast(T('reservedOk'));track('reserve_paid',id);reloadListings()})};
let ed={id:null,photos:[],busy:false};
const AMK=['elev','sec','park','view','smart','pool','sea','garden','balc','ac','road','util'];
function renderPhotos(){$('sPhotos').innerHTML=ed.photos.map((u,i)=>`<div class="pth ${i?'':'cov'}"><img src="${esc(u)}" alt="" data-cov="${i}" ><button type="button" data-rm="${i}" aria-label="Remove" data-al="removeIt">✕</button></div>`).join('');$('sPhStat').textContent=ed.photos.length?ed.photos.length+'/10 · '+T('cover'):''}
function openEditor(l){
 ed={id:l?l.id:null,photos:l?[...(l.photos||[])]:[],busy:false,lat:l&&l.lat!=null?+l.lat:null,lng:l&&l.lng!=null?+l.lng:null};
 $('sT').value=l?l.t.en:'';$('sC').value=l?l.c.en:'';$('sTy').value=l?l.ty:'apt';$('sP').value=l?l.p:'';$('sB').value=l?l.b:'';$('sBa').value=l?l.ba:'';$('sA').value=l?l.a:'';$('sD').value=l?(l.desc||''):'';
 $('sAm').innerHTML=AMK.map(k=>`<label><input type="checkbox" value="${k}" ${l&&(l.am||[]).includes(k)?'checked':''}> ${AM[lang][k]}</label>`).join('');
 $('selT').textContent=l?T('edTitle'):T('sell');$('selP').textContent=CFG.db?T('dbsellp'):T('sellp');$('sGo').textContent=l?T('saveCh'):T('sGo');
 $('sPhWrap').hidden=!CFG.db;$('sGeo').hidden=!CFG.db;if(CFG.db)$('sGeoStat').textContent=T('geoOpt');$('sGeoClear').hidden=true;renderPhotos();$('selld').showModal();if(CFG.db)initPicker()}
async function sellEntry(){if(susBlocked())return;if(!CFG.db&&!CFG.demo)return toast(T('dbOff'));if(CFG.db&&!user){await connect(false);if(!user)return}openEditor(null)}
function openSell(){sellEntry()}
$('navSell').onclick=e=>{e.preventDefault();openSell()};
$('emptySell').onclick=openSell;
// photos are shrunk to JPEG in the browser (max 1600px, under 1.4 MB) before they are uploaded
async function toJpeg(file){
 let bmp;try{bmp=await createImageBitmap(file)}catch(e){bmp=await new Promise((ok,no)=>{const im=new Image();im.onload=()=>ok(im);im.onerror=no;im.src=URL.createObjectURL(file)})}
 const w0=bmp.width||bmp.naturalWidth,h0=bmp.height||bmp.naturalHeight,sc=Math.min(1,1600/Math.max(w0,h0)),c=document.createElement('canvas');
 c.width=Math.round(w0*sc);c.height=Math.round(h0*sc);c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);
 for(const q of [.82,.7,.55]){const b=await new Promise(r=>c.toBlob(r,'image/jpeg',q));if(b&&b.size<1.4*1024*1024)return b}
 throw new Error(T('photoFail'))}
async function uploadPhoto(file){const d=await api('/api/photos',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:await toJpeg(file)});return d.url}
$('sPhBtn').onclick=()=>{if(!user)return toast(T('login1'));$('sPhIn').click()};
$('sPhIn').onchange=async e=>{const files=[...e.target.files];e.target.value='';
 for(const f of files){if(ed.photos.length>=10)break;$('sPhStat').textContent=T('uploading');try{ed.photos.push(await uploadPhoto(f))}catch(err){toast(err.status?err.message:T('photoFail'))}renderPhotos()}};
$('sPhotos').onclick=e=>{const rm=e.target.closest('[data-rm]');if(rm){ed.photos.splice(+rm.dataset.rm,1);return renderPhotos()}
 const cv=e.target.closest('[data-cov]');if(cv){const i=+cv.dataset.cov;if(i>0){ed.photos.unshift(ed.photos.splice(i,1)[0]);renderPhotos()}}};
$('sGo').onclick=async()=>{if(ed.busy)return;
 const f={title:$('sT').value.trim(),city:$('sC').value.trim(),type:$('sTy').value,price_pi:Math.round(+$('sP').value),beds:+$('sB').value||0,baths:+$('sBa').value||0,area:+$('sA').value||0,description:$('sD').value.trim(),amenities:[...document.querySelectorAll('#sAm input:checked')].map(i=>i.value),lat:ed.lat==null?null:ed.lat,lng:ed.lng==null?null:ed.lng};
 if(f.title.length<3||!f.city||!(f.price_pi>0))return toast(T('errF'));
 if(!CFG.db&&!CFG.demo)return toast(T('dbOff'));
 if(!CFG.db)return pay(CFG.fee,payMemo('fee'),{type:'listing'},()=>{L.unshift({id:'demo'+Date.now(),pal:Math.floor(Math.random()*6),ty:f.type,t:{en:f.title,ar:f.title},c:{en:f.city,ar:f.city},p:f.price_pi,b:f.beds,ba:f.baths,a:f.area,desc:f.description,am:f.amenities,demo:true});onlyFav=false;render();$('selld').close();$('browse').scrollIntoView({behavior:'smooth'});toast(T('pub'))});
 if(!user)return toast(T('login1'));
 ed.busy=true;$('sGo').disabled=true;
 try{
  if(ed.id){await api('/api/listings?id='+encodeURIComponent(ed.id),{method:'PATCH',body:{...f,photos:ed.photos}});$('selld').close();toast(T('saved2'));reloadListings();if($('dash').classList.contains('on'))openDash()}
  else{const c=await api('/api/listings',{method:'POST',body:{...f,photos:ed.photos}});track('listing_create',c.id);$('selld').close();
   pay(CFG.fee,payMemo('fee'),{type:'listing',listingId:c.id},()=>{toast(T('pub'));track('listing_paid',c.id);reloadListings()},()=>{window._fromDash=true;location.hash='dash'})}
 }catch(err){toast(err.message||T('err'))}finally{ed.busy=false;$('sGo').disabled=false}};

/* ===== Dashboards: buyer, seller, company ===== */
let dashData={role:'seller',ls:[],rs:[],co:null};
let me={profile:null,company:null,memberships:[]};
const STC={pending_payment:'pend',active:'live',reserved:'live',hidden:'',sold:'',confirmed:'live',expired:''},STK={pending_payment:'st_pending',active:'st_active',reserved:'st_reserved',hidden:'st_hidden',sold:'st_sold',confirmed:'st_confirmed',expired:'st_expired'};
const myRole=()=>((me.profile&&me.profile.account_role)||'');
const needRole=()=>Boolean(me.profile)&&!myRole();
const roleShort=()=>myRole()==='company'?T('rCompany'):myRole()==='buyer'?T('rBuyer'):myRole()==='seller'?T('rSeller'):'—';
const dashTitle=r=>r==='company'?T('dashCompany'):r==='buyer'?T('dashBuyer'):T('dashSeller');
const day=d=>new Date(d).toLocaleDateString('en-GB');
const stat=(n,l)=>`<div class="dstat"><b>${esc(String(n))}</b><small>${esc(l)}</small></div>`;
const dsec=(t,right='')=>`<div class="dsec"><h2>${esc(t)}</h2>${right||''}</div>`;
const empty=t=>`<p class="note" style="margin:4px 0 0">${esc(t)}</p>`;
const resN=n=>`${n} ${n===1?T('resCount1'):T('resCount')}`;

// The profile carries the role. The browser asks; the server decides and answers with what it stored.
async function demoIn(role){
 try{const d=await api('/api/login',{method:'POST',body:{demo:role}});
  if(!d||!d.sessionToken||!d.user)throw new Error('no session');
  user=d.user;A.token=d.sessionToken;try{window.ForsaleToken=function(){return A.token||null}}catch(e){}ST.set('fs-auth','1');ST.set('fs-auth-v',SCOPE_V);$('login').textContent='@'+user.username;flushInc();try{if(!window.ForsaleBeaconArm)throw new Error('beacon script did not load');window.ForsaleBeaconArm()}catch(e){try{console.warn('beacon arm failed',e)}catch(_){}try{window.__beaconArmFailed=String((e&&e.message)||e);setTimeout(function(){try{toast('Health bar could not start. Reload the page.')}catch(_){}},1500)}catch(_){}}
  await loadMe();toast('@'+user.username);goDash();
 }catch(e){toast(T('demoOff'))}}

async function loadMe(){
 me={profile:null,company:null,memberships:[]};
 if(!CFG.db||!user)return me;
 try{const d=await api('/api/my?what=me');me={profile:(d&&d.profile)||null,admin:Boolean(d&&d.admin),suspended:Boolean(d&&d.suspended),company:(d&&d.company)||null,memberships:(d&&d.memberships)||[]}}catch(e){}
 return me}

let rolePick='';
function openRolePicker(cur){
 if(!user)return toast(T('login1'));
 rolePick=cur||myRole()||'';
 const b=$('roleb'),card=(k,t,d)=>`<button type="button" class="rcard ${rolePick===k?'on':''}" data-role="${k}"><b>${esc(t)}</b><small>${esc(d)}</small></button>`;
 b.innerHTML=`<h2 style="font-size:24px;margin-bottom:6px">${esc(T('roleTitle'))}</h2><p class="loc" style="margin-bottom:10px;line-height:1.6">${esc(T('roleSub'))}</p>
 ${card('buyer',T('roleBuyer'),T('roleBuyerD'))}${card('seller',T('roleSeller'),T('roleSellerD'))}${card('company',T('roleCompany'),T('roleCompanyD'))}
 <div id="coWrap" ${rolePick==='company'?'':'hidden'} style="margin-top:4px"><input id="coName" maxlength="120" placeholder="${esc(T('roleCoPh'))}" value="${esc((me.profile&&me.profile.company_name)||'')}" style="width:100%;border:1px solid var(--line);background:var(--surf);color:var(--ink);border-radius:14px;padding:12px 14px;font:inherit;outline:0"><div class="note" style="margin:6px 0 0">${esc(T('roleCoName'))}</div></div>
 <button class="btn" id="roleGo" style="background:var(--btn);color:var(--btnink)">${esc(T('roleGo'))}</button>
 ${myRole()?`<button class="btn" style="background:none;color:var(--mut)" data-al="close">${esc(T('close'))}</button>`:''}`;
 b.querySelectorAll('[data-role]').forEach(el=>el.onclick=()=>{rolePick=el.dataset.role;b.querySelectorAll('[data-role]').forEach(x=>x.classList.toggle('on',x===el));$('coWrap').hidden=rolePick!=='company'});
 b.querySelector('#roleGo').onclick=()=>saveRole();
 $('roled').showModal()}

async function saveRole(){
 if(!rolePick)return;
 const body={account_role:rolePick};
 if(rolePick==='company'){const n=(($('coName')&&$('coName').value)||'').trim();if(n.length<2||n.length>120)return toast(T('roleNeedName'));body.company_name=n}
 const go=$('roleGo');if(go)go.disabled=true;
 try{const r=await api('/api/my',{method:'POST',body:{...body,action:'role'}});me.profile=r.profile;$('roled').close();toast(T('roleSaved'));
  if(rolePick==='company')goDash();else if(location.hash==='#dash')openDash();}
 catch(e){toast(e.message||T('roleSavedErr'))}
 finally{if(go)go.disabled=false}}

function goDash(){window._fromDash=true;location.hash='dash'}
function closeDash(){$('dash').classList.remove('on');if(!window.curPg)document.body.style.overflow=''}
function dashBack(){if(window._fromDash)history.back();else{history.replaceState(null,'',location.pathname+location.search);route()}}

async function openDash(){
 if(!CFG.db)return toast(T('dbOff'));
 if(!user){await connect(false);if(!user){if(location.hash==='#dash')dashBack();return}}
 if(!me.profile)await loadMe();
 const role=myRole()||'seller';
 const el=$('dash');el.classList.add('on');document.body.style.overflow='hidden';
 el.innerHTML=`<div class="pgbar"><button class="ib" id="dBack" aria-label="${T('back')}">${lang==='ar'?'→':'←'}</button><b>${esc(dashTitle(role))}</b><button class="ncb" id="dRole" style="margin:0">${esc(myRole()?T('roleChange'):T('rolePick'))}</button>${role==='buyer'?'':`<button class="ncb" id="dAdd">${T('addl')}</button>`}</div><div class="dw"><p>${T('loading')}</p></div>`;
 try{
  if(role==='company'){const [co,mr]=await Promise.all([api('/api/my?what=company'),api('/api/my?what=reservations')]);dashData={role,co,rs:(mr&&mr.reservations)||[],ls:[]}}
  else if(role==='buyer'){const mr=await api('/api/my?what=reservations');dashData={role,co:null,rs:(mr&&mr.reservations)||[],ls:[]}}
  else{const [a,b]=await Promise.all([api('/api/my?what=listings'),api('/api/my?what=reservations')]);
   dashData={role,co:null,ls:((a&&a.listings)||[]).map(r=>({...fromDb(r),status:r.status,res:r.reservations||[]})),rs:(b&&b.reservations)||[]}}
  renderDash();
 }catch(e){el.querySelector('.dw').innerHTML=`<p>${esc(e.message||T('loadFail'))}</p>`}}

/* The owner console lives in /admin.js, fetched the first time an admin opens it: 21 KB of code that only an admin
   can run has no business in every visitor's first load. Everything it uses from this page is already global, so the
   file needs no bridge - only these two entry points, which the hash router already calls. */
let admLoading=null;
function openAdmin(tab){
 // A signed-in non-admin is told no without downloading anything; the file's own guard still runs for everyone else.
 // Only refuse without downloading when the role is known: before the profile loads there is nothing to judge, and
 // the file's own guard runs anyway.
 if(me&&me.profile&&!me.admin){toast(T('admNo'));return}
 const go=()=>window.__admOpen?window.__admOpen(tab):undefined;
 if(window.__admOpen)return go();
 if(!admLoading)admLoading=new Promise((resolve,reject)=>{
  const s=document.createElement('script');
  s.src='/admin.js';
  s.onload=()=>resolve();
  s.onerror=()=>{admLoading=null;toast(T('loadFail'));reject(new Error('the owner console could not be loaded'))};
  document.head.appendChild(s);
 });
 return admLoading.then(go,()=>{});
}
function closeAdm(){if(window.__admClose)window.__admClose()}

function renderDash(){const {role,ls,rs,co}=dashData,el=$('dash').querySelector('.dw');
 if(role==='company')renderCompany(el,co,rs);
 else if(role==='buyer')renderBuyer(el,rs);
 else renderSeller(el,ls,rs);
 // after the role render: each of the three replaces the panel's whole contents
 const banner=susBanner();if(banner)el.insertAdjacentHTML('afterbegin',banner)}

/* seller: my listings and their state, who reserved each, and what is waiting on me */
function renderSeller(el,ls,rs){
 const pending=ls.filter(l=>l.status==='pending_payment').length,reqs=ls.reduce((n,l)=>n+l.res.length,0);
 const wait=[pending?`${pending} ${T('wNeedsPay')}`:'',reqs?`${reqs} ${reqs===1?T('wNewReq1'):T('wNewReq')}`:''].filter(Boolean);
 el.innerHTML=`<div class="dstats">${stat(ls.length,T('mine'))}${stat(ls.filter(l=>l.status==='active').length,T('st_active'))}${stat(reqs,reqs===1?T('resCount1'):T('resCount'))}${stat(pending,T('st_pending'))}</div>`
 +(wait.length?`<div class="warn">${esc(T('waiting'))}: ${esc(wait.join(' · '))}</div>`:`<p class="note" style="margin:12px 0 0">${esc(T('allClear'))}</p>`)
 +(ls.length?ls.map(l=>{const th=l.photos[0]?`<img src="${esc(l.photos[0])}" alt="">`:scene(l,160,120,'d'+String(l.id).replace(/\W/g,'')),pend=l.status==='pending_payment';
  return `<div class="dl" data-id="${esc(l.id)}"><div class="th">${th}</div><div><b>${esc(l.t.en)}</b><div class="loc">📍 ${esc(l.c.en)} · ${fmt(l.p)} π</div><span class="chip2 ${STC[l.status]||''}">${T(STK[l.status])}</span> <span class="loc">${resN(l.res.length)}</span>
  ${l.res.length?`<div class="loc">${l.res.map(x=>'@'+esc(x.buyer||'?')).join(' · ')}</div>`:''}
  ${l.res.map(x=>`<div class="acts"><button data-act="msg" data-rid="${esc(x.id)}">${esc(T('msgOpen'))}</button></div>`).join('')}
  ${l.res.filter(x=>x.status==='paid').map(x=>`<div class="acts"><button class="pri" data-act="resconfirm" data-rid="${esc(x.id)}">${esc(T('resConfirm'))}</button><button data-act="resrelease" data-rid="${esc(x.id)}">${esc(T('resRelease'))}</button></div>`).join('')}
  <div class="acts">${pend?`<button class="pri" data-act="pay">${T('act_pay')}</button>`:`<button data-act="view">${T('act_view')}</button>`}<button data-act="edit">${T('act_edit')}</button>${l.status==='active'?`<button data-act="hidden">${T('act_hide')}</button>`:l.status==='hidden'?`<button data-act="active">${T('act_show')}</button>`:''}${l.status==='active'||l.status==='hidden'?`<button data-act="sold">${T('act_sold')}</button>`:''}<button class="dng" data-act="deleted">${T('act_del')}</button></div></div></div>`}).join(''):`<p>${T('noMine')}</p>`)
 +`<h3 class="serif" style="font-size:24px;margin:28px 0 12px">${T('myres')}</h3>`+(rs.length?rs.map(r=>`<div class="dl"><div class="th">${r.listing&&r.listing.photos&&r.listing.photos[0]?`<img src="${esc(r.listing.photos[0])}" alt="">`:scene({id:r.listing?r.listing.id:'r',pal:2,ty:'apt'},160,120,'mr'+String(r.id).replace(/\W/g,''))}</div><div><b>${esc(r.listing?r.listing.title:T('resGone'))}</b><div class="loc">📍 ${esc(r.listing?r.listing.city:'')}${r.listing?' · ':''}${r.listing?'':esc(T('resGoneNote'))}${r.listing?' · '+day(r.created_at):''}</div>${r.listing?`<div class="acts"><button data-act="viewres" data-lid="${esc(r.listing.id)}">${T('act_view')}</button></div>`:''}</div></div>`).join(''):`<p>${T('noMyRes')}</p>`)
}

/* buyer: saved homes, the requests made, and a place for saved searches when search v2 lands */
function renderBuyer(el,rs){
 const saved=L.filter(x=>isFav(x));
 el.innerHTML=`<div class="dstats">${stat(favs.size,T('savedHomes'))}${stat(rs.length,T('myReq'))}</div>`
 +dsec(T('savedHomes'))+(saved.length?saved.map(x=>`<div class="mrow"><div class="av">🏠</div><div><b>${esc(x.t[lang])}</b><small>📍 ${esc(x.c[lang])} · ${fmt(x.p)} π</small></div><button data-act="view" data-lid="${esc(x.id)}">${esc(T('viewListing'))}</button></div>`).join(''):empty(T('savedEmpty')))
 +dsec(T('myReq'))+(rs.length?rs.map(r=>{const st=r.status&&STK[r.status]?`<span class="chip2 ${STC[r.status]||''}">${T(STK[r.status])}</span> `:'',exp=r.expires_at&&r.status==='paid'?`<small> · ${esc(T('resExpires'))} ${esc(day(r.expires_at))}</small>`:'',rf=r.refund_pending?`<div class="warn" style="margin-top:6px">${esc(T('resRefundPending'))}</div>`:r.refund_sent?`<div class="warn" style="margin-top:6px">${esc(T('resRefundSent'))}${r.refund_sent_at?' · '+esc(day(r.refund_sent_at)):''}</div>`:'';
 return `<div class="mrow"><div class="av">π</div><div><b>${esc(r.listing?r.listing.title:T('resGone'))}</b><small>${st}📍 ${esc(r.listing?r.listing.city:'')} · ${day(r.created_at)}${exp}</small>${rf}</div>${r.listing?`<button data-act="viewres" data-lid="${esc(r.listing.id)}">${esc(T('viewListing'))}</button>`:''}<button data-act="msg" data-rid="${esc(r.id)}">${esc(T('msgOpen'))}${r.unread?` (${r.unread})`:''}</button></div>`}).join(''):empty(T('buyerEmpty')))
 +dsec(T('savedSearch'))+empty(T('savedSoon'))
}

/* company: every listing the company owns, who posted what, the requests across them, simple counts */
function renderCompany(el,co,rs){
 if(!co||!co.company)return el.innerHTML=`<p class="note">${esc(T('loadFail'))}</p>`;
 const holder=myRole()==='company',c=co.counts;
 const team=co.members.length?co.members.map(m=>`<div class="mrow"><div class="av">${esc((m.username||'?').charAt(0).toUpperCase())}</div><div><b>@${esc(m.username||'?')}</b><small>${m.posted} ${esc(m.posted===1?T('posts1'):T('posts'))} · ${esc(m.role==='owner'?T('mOwner'):T('mMember'))}</small></div>${holder?`<button data-act="rmmember" data-uid="${esc(m.uid)}">✕</button>`:''}</div>`).join(''):empty(T('noTeam'));
 const add=holder?`<div class="addteam"><input id="mName" maxlength="40" placeholder="${esc(T('teamPh'))}"><button data-act="addmember">${esc(T('teamAddBtn'))}</button></div>`:'';
 const rows=co.listings.length?co.listings.map(l=>{const x={...fromDb(l),status:l.status,res:l.reservations||[]},th=x.photos[0]?`<img src="${esc(x.photos[0])}" alt="">`:scene(x,160,120,'c'+String(x.id).replace(/\W/g,'')),pend=x.status==='pending_payment';
  return `<div class="dl" data-id="${esc(x.id)}"><div class="th">${th}</div><div><b>${esc(x.t.en)}</b><div class="loc">📍 ${esc(x.c.en)} · ${fmt(x.p)} π · ${esc(T('postedBy'))} <bdi dir="ltr">@${esc(l.posted_by_name||'?')}</bdi></div><span class="chip2 ${STC[x.status]||''}">${T(STK[x.status])}</span> <span class="loc">${resN(x.res.length)}</span>
  <div class="acts">${pend?`<button class="pri" data-act="pay">${T('act_pay')}</button>`:`<button data-act="view">${T('act_view')}</button>`}<button data-act="edit">${T('act_edit')}</button>${x.status==='active'?`<button data-act="hidden">${T('act_hide')}</button>`:x.status==='hidden'?`<button data-act="active">${T('act_show')}</button>`:''}<button class="dng" data-act="deleted">${T('act_del')}</button></div></div></div>`}).join(''):empty(T('coNone'));
 const reqs=co.requests.length?co.requests.map(r=>`<div class="mrow"><div class="av">π</div><div><b>${esc(r.listing||'')}</b><small>@${esc(r.buyer||'?')} · ${day(r.created_at)}</small></div><button data-act="viewres" data-lid="${esc(r.listing_id)}">${esc(T('viewListing'))}</button></div>`).join(''):empty(T('noReq'));
 const st=co.company.verified
  ? `<div class="note" role="status" style="margin:6px 0 0"><b>${esc(T('coVerified'))}</b>${co.company.verified_at?' \u00b7 '+esc(T('coBadgeOn'))+' '+esc(day(co.company.verified_at)):''}</div><div class="note">${esc(T('coExplain'))}</div>`
  : `<div class="note" role="status" style="margin:6px 0 0"><b>${esc(T('coUnverified'))}</b></div>`;
 el.innerHTML=`<div class="dhead" style="padding:0"><h1>${esc(co.company.name||T('dashCompany'))}</h1>${st}<div class="note">${esc(T('coRenameWarn'))}</div></div>`
 +`<div class="dstats">${stat(c.listings,T('coListings'))}${stat(c.active,T('st_active'))}${stat(c.requests,c.requests===1?T('reqCount1'):T('reqCount'))}${stat(c.team,T('team'))}</div>`
 +dsec(T('team'))+team+add
 +dsec(T('coListings'))+rows
 +dsec(T('coRequests'))+reqs
}

/* one thread per reservation: open it, render it, and poll only while it is open AND the tab is visible */
let msgRid=null,msgPoll=null;
function stopMsgPoll(){if(msgPoll){clearInterval(msgPoll);msgPoll=null}}
function startMsgPoll(){stopMsgPoll();msgPoll=setInterval(()=>{const d=$('msgd');if(document.hidden||!d||!d.hasAttribute('open'))return;renderThread()},15000)}
async function renderThread(){
 if(!msgRid)return;
 try{
  const d=await api('/api/my?what=messages&reservation_id='+encodeURIComponent(msgRid));
  const box=$('msgList');
  box.innerHTML=(d.messages||[]).map(m=>`<div class="mrow" style="align-items:flex-start"><div class="av">${m.mine?'π':'@'}</div><div style="flex:1"><small>${esc(day(m.created_at))}</small><div style="white-space:pre-wrap">${esc(m.body)}</div></div></div>`).join('')||`<p class="note">${esc(T('msgNone'))}</p>`;
  box.scrollTop=box.scrollHeight;
  $('msgClosed').hidden=!d.closed;$('msgIn').disabled=Boolean(d.closed);$('msgSend').disabled=Boolean(d.closed);
  await api('/api/my',{method:'POST',body:{action:'messages-seen',reservation_id:msgRid}}).catch(()=>{});
 }catch(e){}
}
async function openThread(rid){
 msgRid=rid;const d=$('msgd');if(d&&d.showModal)d.showModal();await renderThread();startMsgPoll();
}
/* The panels are divs, not <dialog>s, so nothing kept focus inside: Tab walked into the page behind. While one is
   open the rest of the page is inert, Tab wraps inside it, and Escape closes it as its own control does. */
function overlayOpen(){return ['lb','pg','dash','adm'].map(id=>$(id)).find(el=>el&&el.classList.contains('on'))||null}
function syncOverlay(){
 const ov=overlayOpen();
 for(const el of document.body.children){if(el===ov||el.id==='toast'){el.inert=false;continue}el.inert=!!ov}
 if(ov&&!ov.contains(document.activeElement)){
  const f=ov.querySelector('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])');
  if(f)try{f.focus({preventScroll:true})}catch(e){}
 }
}
function overlayKeys(e){
 const ov=overlayOpen();if(!ov)return;
 if(e.key==='Escape'){e.preventDefault();if(ov.id==='lb')$('lb').classList.remove('on');
  // the page's own back control knows whether to go back in history or replace the hash; Escape uses it rather than
  // leaving the URL on #p<id> with nothing shown, where tapping the same card again would do nothing
  else if(ov.id==='pg'){const b=$('pgBack');if(b)b.click();else hidePg()}
  else if(ov.id==='dash')dashBack();else closeAdm();return}
 if(e.key!=='Tab')return;
 const f=[...ov.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter(el=>!el.disabled&&el.offsetParent!==null);
 if(!f.length)return;
 const first=f[0],last=f[f.length-1],a=document.activeElement;
 if(e.shiftKey&&(a===first||!ov.contains(a))){e.preventDefault();try{last.focus()}catch(x){}}
 else if(!e.shiftKey&&(a===last||!ov.contains(a))){e.preventDefault();try{first.focus()}catch(x){}}
}
new MutationObserver(syncOverlay).observe(document.body,{subtree:true,attributes:true,attributeFilter:['class'],childList:true});
document.addEventListener('keydown',overlayKeys,true);
document.addEventListener('visibilitychange',()=>{const d=$('msgd');if(document.hidden)stopMsgPoll();else if(d&&d.hasAttribute('open'))startMsgPoll()});
const msgSendEl=$('msgSend');
if(msgSendEl)msgSendEl.onclick=async()=>{
 const i=$('msgIn'),v=((i&&i.value)||'').trim();if(!v||!msgRid||msgSendEl.dataset.busy==='1')return;
 // one send at a time: a double tap posted twice
 msgSendEl.dataset.busy='1';msgSendEl.disabled=true;
 try{if(susBlocked())return;await api('/api/my',{method:'POST',body:{action:'message-send',reservation_id:msgRid,body:v}});i.value='';await renderThread()}catch(err){toast(err.message||T('err'))}
 finally{delete msgSendEl.dataset.busy;msgSendEl.disabled=false}
};
const availEl=$('availF');if(availEl)availEl.onchange=()=>reloadListings();
// The armed decision and its deadline: module state, not a flag on the button, so a re-render cannot drop it.
let armed={key:'',until:0};
$('dash').onclick=async e=>{
 if(e.target.closest('#dBack'))return dashBack();
 if(e.target.closest('#dRole'))return openRolePicker();
 if(e.target.closest('#dAdd'))return sellEntry();
const b=e.target.closest('[data-act]');if(!b)return;const act=b.dataset.act;
 if(act==='msg'){openThread(b.dataset.rid);return}
 if(act==='viewres'){window._fromCard=true;location.hash='p'+b.dataset.lid;return}
 if(act==='resconfirm'||act==='resrelease'){const rid=b.dataset.rid,key=act+':'+rid;
  // Two taps, but the target must not move between them: arming used to rewrite the label, which wrapped the
  // pill onto another line and pushed it out from under the finger, and the flag lived on the node, so a re-render
  // dropped it. State in `armed`, question in the toast - fixed on screen, and it takes no taps.
  if(armed.key!==key||Date.now()>armed.until){armed={key,until:Date.now()+10000};
   toast(act==='resconfirm'?T('resConfirmAsk'):T('resReleaseAsk'),10000);return}
  armed={key:'',until:0};
  if(b.dataset.busy==='1')return;b.dataset.busy='1';b.disabled=true;
  try{await api('/api/my',{method:'POST',body:{action:act==='resconfirm'?'reservation-confirm':'reservation-release',id:rid}});await openDash();toast(T('ok'))}
  catch(err){b.disabled=false;delete b.dataset.busy;toast(err.message||T('err'))}
  return}
 if(act==='addmember'){const i=$('mName'),u=((i&&i.value)||'').trim().replace(/^@/,'');if(!u)return toast(T('teamPh'));
  try{const r=await api('/api/my',{method:'POST',body:{action:'team-add',username:u}});dashData.co=r;renderDash();toast(T('teamAdded'))}catch(err){toast(err.message||T('err'))}return}
 if(act==='rmmember'){try{const r=await api('/api/my',{method:'POST',body:{action:'team-remove',uid:b.dataset.uid}});dashData.co=r;renderDash();toast(T('teamRemoved'))}catch(err){toast(err.message||T('err'))}return}
 if(act==='view'&&b.dataset.lid){window._fromCard=true;location.hash='p'+b.dataset.lid;return}
 const row=b.closest('.dl'),id=row&&row.dataset.id,l=dashData.ls.find(x=>String(x.id)===id);if(!l)return;
 if(act==='view'){window._fromCard=true;location.hash='p'+id;return}
 if(act==='edit')return openEditor(l);
 if(act==='pay')return pay(CFG.fee,payMemo('fee'),{type:'listing',listingId:id},()=>{toast(T('pub'));reloadListings();openDash()});
 if(act==='deleted'&&!confirm(T('confirmDel')))return;
 try{await api('/api/listings?id='+encodeURIComponent(id),{method:'PATCH',body:{status:act}});reloadListings();openDash()}catch(err){toast(err.message||T('err'))}};

/* ===== Property details page ===== */
const AMS={1:['elev','sec','park','view','smart'],2:['pool','sea','park','sec','garden','smart'],3:['elev','view','sec','park'],4:['elev','smart','balc'],5:['elev','park','sec','ac'],6:['road','util']};
const AM={en:{elev:'Elevator',sec:'24/7 security',park:'Parking',view:'City view',smart:'Smart home',pool:'Private pool',sea:'Sea view',garden:'Garden',balc:'Balcony',ac:'Central A/C',road:'Road access',util:'Utilities nearby'},ar:{elev:'مصعد',sec:'أمن على مدار الساعة',park:'مواقف سيارات',view:'إطلالة على المدينة',smart:'منزل ذكي',pool:'مسبح خاص',sea:'إطلالة بحرية',garden:'حديقة',balc:'شرفة',ac:'تكييف مركزي',road:'وصول مباشر للطريق',util:'مرافق قريبة'}};
const TYN={apt:'apt',villa:'villa',com:'com',land:'land'};
function room(l,k,u){const [a,b,c,d]=PAL[l.pal],W=600,H=400;
 let s=`<defs><linearGradient id="${u}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".7" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="#FFF8F1"/><rect y="292" width="${W}" height="108" fill="#EBD5BD"/><rect y="288" width="${W}" height="6" fill="#D7BC9F"/>`;
 const win=(x,y,w,h)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${u}s)" stroke="#fff" stroke-width="8"/><circle cx="${x+w*.72}" cy="${y+h*.45}" r="${h*.13}" fill="#FFB02E"/><rect x="${x+w/2-2}" y="${y}" width="4" height="${h}" fill="#fff"/>`;
 if(k==='living')s+=win(60,50,230,170)+`<rect x="335" y="70" width="90" height="120" rx="6" fill="${d}" opacity=".35"/><rect x="445" y="95" width="90" height="80" rx="6" fill="${b}" opacity=".6"/><ellipse cx="300" cy="364" rx="200" ry="24" fill="${d}" opacity=".25"/><rect x="110" y="262" width="380" height="50" rx="16" fill="${d}"/><rect x="90" y="250" width="44" height="66" rx="14" fill="${d}"/><rect x="466" y="250" width="44" height="66" rx="14" fill="${d}"/><rect x="132" y="224" width="336" height="48" rx="16" fill="${d}" opacity=".85"/><rect x="250" y="322" width="100" height="24" rx="8" fill="#fff" stroke="#D7BC9F"/><rect x="552" y="190" width="6" height="106" fill="#8a6a4a"/><ellipse cx="555" cy="186" rx="26" ry="16" fill="#FFD36B"/>`;
 else if(k==='bed')s+=win(350,50,200,160)+`<rect x="60" y="130" width="250" height="90" rx="10" fill="${d}" opacity=".5"/><rect x="50" y="220" width="280" height="90" rx="14" fill="#fff"/><rect x="50" y="250" width="280" height="62" rx="10" fill="${d}"/><rect x="70" y="205" width="90" height="34" rx="12" fill="#FFE9D6"/><rect x="190" y="205" width="90" height="34" rx="12" fill="#FFE9D6"/><rect x="345" y="248" width="60" height="62" rx="6" fill="#C49A6C"/><rect x="415" y="264" width="150" height="14" rx="7" fill="${d}" opacity=".4"/><ellipse cx="300" cy="366" rx="210" ry="22" fill="${d}" opacity=".2"/>`;
 else if(k==='kitchen')s+=`<rect x="30" y="40" width="540" height="90" rx="8" fill="${d}" opacity=".85"/>`+[0,1,2,3,4].map(i=>`<rect x="${42+i*106}" y="50" width="94" height="70" rx="4" fill="#fff" opacity=".35"/>`).join('')+`<rect x="30" y="196" width="540" height="96" fill="${d}"/><rect x="24" y="186" width="552" height="14" fill="#fff"/><rect x="230" y="150" width="140" height="6" fill="#444"/><rect x="120" y="262" width="360" height="50" rx="6" fill="#fff"/><rect x="110" y="250" width="380" height="14" rx="6" fill="#E8D6C2"/>`+[170,300,430].map(x=>`<line x1="${x}" y1="0" x2="${x}" y2="40" stroke="#444" stroke-width="2"/><ellipse cx="${x}" cy="48" rx="20" ry="12" fill="#FFD36B"/>`).join('');
 else if(k==='bath')s+=`<rect width="${W}" height="288" fill="#EAF6F4"/>`+Array.from({length:12},(_,i)=>`<line x1="${i*50}" y1="0" x2="${i*50}" y2="288" stroke="#fff" stroke-width="2"/>`).join('')+`<rect x="60" y="60" width="130" height="170" rx="10" fill="${a}" stroke="#fff" stroke-width="8"/><circle cx="125" cy="145" r="34" fill="${c}" opacity=".7"/><rect x="250" y="210" width="300" height="86" rx="40" fill="#fff" stroke="#CFE3E0" stroke-width="3"/><rect x="262" y="222" width="276" height="50" rx="26" fill="${a}" opacity=".35"/><rect x="460" y="130" width="8" height="80" fill="#B5C6C3"/><rect x="380" y="130" width="90" height="8" rx="4" fill="#B5C6C3"/>`;
 return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${s}</svg>`}
function viewImg(l,u){let r='';for(let i=0;i<21;i++)r+=`<rect x="${i*30}" y="340" width="3" height="60" fill="#fff" opacity=".85"/>`;return scene(l,600,400,u).replace('</svg>',`<rect y="332" width="600" height="8" fill="#fff"/>${r}</svg>`)}
// a photo that 404s leaves the sample placeholder, not a blank white slide
// Issue 6: an image that cannot load falls back to the same thing its inline onerror used to do, from one listener
// rather than an attribute in the markup - a script-src without 'unsafe-inline' blocks the attribute, not the listener.
// 'error' does not bubble, so it is caught in the capture phase.
document.addEventListener('error', e => {
  const el = e.target;
  if (!el || el.tagName !== 'IMG') return;
  try {
    if (el.dataset && el.dataset.scene && window.scene && window.FS) { el.outerHTML = window.scene(window.FS.find(v => String(v.id) === el.dataset.scene)); return; }
    const art = el.closest && el.closest('article');
    if (art && art.dataset && art.dataset.id && typeof scene === 'function' && typeof findL === 'function') { el.outerHTML = scene(findL(art.dataset.id)); return; }
  } catch (err) { /* the fallback below is still better than a broken image */ }
  imgFail(el);
}, true);

// Issue 6: the dialog close buttons. They carried data-al="close" in the markup.
document.addEventListener('click', e => {
  const t = e.target;
  if (!t || !t.closest) return;
  const d = t.closest('dialog');
  // close buttons: every one of them used to carry onclick="this.closest('dialog').close()"
  const x = t.closest('button.x');
  if (x && d) {
    if (d.id === 'msgd' && typeof stopMsgPoll === 'function') stopMsgPoll();
    d.close();
    return;
  }
  // the buy and report buttons used to carry the id inside an inline onclick; the id is a data attribute now
  const buyBtn = t.closest('[data-buy]');
  if (buyBtn) { buy(buyBtn.dataset.buy); return; }
  const rep = t.closest('[data-report]');
  if (rep) { report(rep.dataset.report); }
});

function imgFail(el){const d=document.createElement('div');d.className='phfallback';d.setAttribute('aria-hidden','true');d.textContent='📷';if(el&&el.parentNode)el.parentNode.replaceChild(d,el)}
function photosOf(l,u){
 if(l.photos&&l.photos.length)return l.photos.map(x=>({lab:'',h:`<img src="${esc(x)}" alt="" loading="lazy" >`}));
 const K=l.ty==='land'?['ext','ext2','aer']:l.ty==='com'?['ext','lobby','view','ext2']:['ext','liv','kit','bed','bat','view'];
 return K.map((k,i)=>{const id=u+i;const h=k==='ext'?scene(l,600,400,id):k==='ext2'||k==='aer'?scene({...l,id:seedOf(l)+7*(i+1)},600,400,id):k==='view'?viewImg(l,id):room(l,k==='lobby'?'living':k==='liv'?'living':k==='kit'?'kitchen':k==='bed'?'bed':'bath',id);
  return {lab:T('ph_'+(k==='ext2'?'ext':k)),h}})}
function desc(x){const c=x.c[lang],a=fmt(x.a);const D={en:{apt:`Bright ${a} m² apartment with ${x.b} bedrooms and ${x.ba} bathrooms in ${c}.`,villa:`Spacious ${a} m² villa with ${x.b} bedrooms and ${x.ba} bathrooms in ${c}.`,com:`Prime ${a} m² commercial space in ${c}.`,land:`${a} m² investment land plot in ${c}.`},ar:{apt:`شقة مشرقة بمساحة ${a} م² و${x.b} غرف نوم و${x.ba} حمامات في ${c}.`,villa:`فيلا واسعة بمساحة ${a} م² و${x.b} غرف نوم و${x.ba} حمامات في ${c}.`,com:`مساحة تجارية مميزة بمساحة ${a} م² في ${c}.`,land:`قطعة أرض استثمارية بمساحة ${a} م² في ${c}.`}};return esc(D[lang][x.ty])}
let lbList=[],lbI=0;
function lbShow(i){lbI=(i+lbList.length)%lbList.length;$('lbi').innerHTML=lbList[lbI].h.replace(/id="([^"]+)"/g,'id="L$1"').replace(/url\(#([^)]+)\)/g,'url(#L$1)');$('lbc').textContent=(lbI+1)+' / '+lbList.length+(lbList[lbI].lab?' · '+lbList[lbI].lab:'')}
function lbOpen(i){$('lb').classList.add('on');lbShow(i)}
$('lbx').onclick=()=>$('lb').classList.remove('on');$('lbp').onclick=()=>lbShow(lbI-1);$('lbn').onclick=()=>lbShow(lbI+1);
let tx=0;$('lb').addEventListener('touchstart',e=>{tx=e.touches[0].clientX},{passive:true});$('lb').addEventListener('touchend',e=>{const d=e.changedTouches[0].clientX-tx;if(Math.abs(d)>50)lbShow(lbI+(d<0?1:-1))});
addEventListener('keydown',e=>{if($('lb').classList.contains('on')){if(e.key==='Escape')$('lb').classList.remove('on');if(e.key==='ArrowRight')lbShow(lbI+1);if(e.key==='ArrowLeft')lbShow(lbI-1)}});
/* the company line on a card: the name and the badge in words, with the date when there is one */
function coBadge(x){
 const c=x.sellerCompany;if(!c||!c.name)return '';
 const word=c.verified?T('coVerified'):T('coUnverified');
 const when=c.verified&&c.verified_at?' \u00b7 '+esc(T('coBadgeOn'))+' '+esc(day(c.verified_at)):'';
 return `<div class="loc" role="note" aria-label="${esc(c.name)} \u2014 ${esc(word)}"><span aria-hidden="true">${c.verified?'\u2714':'\u25cb'}</span> <bdi>${esc(c.name)}</bdi> \u00b7 ${esc(word)}${when}</div>`;
}
function showPg(id){id=String(id);const x=findL(id);if(!x){if(CFG.db&&/^[0-9a-f-]{36}$/i.test(id)){api('/api/listings?id='+id).then(r=>{if(!findL(id))L.push(fromDb(r));showPg(id)}).catch(hidePg)}else hidePg();return}
 if(!window.curPg)window._lastFocus=document.activeElement;window.curPg=id;const ph=photosOf(x,'p'+id+'_'),n=ph.length,fav=favs.has(id),am=x.am||AMS[x.id]||[],sim=L.filter(v=>String(v.id)!==id).slice(0,3);lbList=photosOf(x,'q'+id+'_');
 const ppm=x.a?fmt2(Math.round(x.p/x.a*100)/100)+' π':'—',own=x.db?(x.seller?'<bdi dir="ltr">@'+esc(x.seller)+'</bdi>':T('noSeller')):(x.demo?'@'+esc(user?user.username:'you'):T('sowner'));
 // Two facts about the seller, never a verdict: the month they joined, and - only once there are at least three
 // resolved reservations - how many were confirmed against how many were released or expired. The month is written
 // with the digits of the reader's language and the direction of its script, like every other date on the page.
 const trust=(()=>{const t=x.trust;if(!t)return '';
  const since=t.member_since?`${esc(T('trustSince'))} <bdi>${esc(t.member_since)}</bdi>`:'';
  const counts=(t.confirmed==null&&t.released==null)?'':` · <bdi>${esc(String(t.confirmed))}</bdi> ${esc(T('trustConfirmed'))} · <bdi>${esc(String(t.released))}</bdi> ${esc(T('trustReleased'))}`;
  return (since||counts)?`<div class="loc" style="margin-top:4px">${since}${counts}</div>`:''})();
 // A1: while reservations are closed there is no buy button and no fee to read, on any listing - and the way to
 // talk to the seller is kept, because closing reservations is not closing the conversation.
 const closed=CFG.reservations_open===false;
 const buy=x.db?(closed?'':(x.status==='reserved'
   ?`<button class="btn" disabled aria-disabled="true" style="opacity:.6">${esc(T('st_reserved'))}</button>`
   :`<button class="btn" style="background:var(--btn);color:var(--btnink)" data-buy="${id}">π ${T('buy')} · ${CFG.reserve} π</button>`))
  :`<button class="btn" id="sampleBtn" style="background:var(--sec);color:var(--mut)" aria-disabled="true">${T('sampleBtn')}</button>`;
 // The seller conversation on a reservation that already exists, if there is one: hidden until the answer says so.
 const msgBtn=closed&&x.db?`<button class="btn" id="pgMsg" hidden style="background:var(--acc);color:var(--accink)">${esc(T('msgSeller'))}</button>`:'';
 $('pg').innerHTML=`<div class="pgbar"><button class="ib" id="pgBack" aria-label="${T('back')}">${lang==='ar'?'→':'←'}</button><b>${esc(x.t[lang])}</b><button class="ib" id="pgShare" aria-label="${T('share')}">⤴</button><button class="ib ${fav?'on':''}" id="pgFav" aria-label="Save" data-al="saveBtn">♥</button></div>
 <div class="pgw"><div class="gal"><div class="cnt" id="cnt" dir="ltr">1 / ${n}</div><button class="arr p" id="aP">‹</button><button class="arr n" id="aN">›</button><div class="trk" id="trk">${ph.map((p,i)=>`<div class="sl" data-i="${i}">${p.h}${p.lab?`<span>${p.lab}</span>`:''}</div>`).join('')}</div></div>
 <div class="thumbs" id="thumbs">${ph.map((p,i)=>`<button class="${i?'':'on'}" data-i="${i}">${p.h.replace(/id="([^"]+)"/g,'id="T$1"').replace(/url\(#([^)]+)\)/g,'url(#T$1)')}</button>`).join('')}</div>
 <div class="note">${x.photos&&x.photos.length?'':T(x.db?'noPhotos':'illus')}</div>
 <div class="pgcols"><div class="pgmain"><h1 style="margin-top:10px">${esc(x.t[lang])}</h1><div class="loc" style="margin-top:6px">📍 ${esc(x.c[lang])}</div>
 <div class="facts">${x.b?`<div><b>🛏 ${x.b}</b><small>${T('beds')}</small></div>`:''}${x.ba?`<div><b>🛁 ${x.ba}</b><small>${T('baths')}</small></div>`:''}<div><b>📐 ${fmt(x.a)}</b><small>${T('area')}</small></div><div><b>🏷 ${T(TYN[x.ty])}</b></div><div><b>${ppm}</b><small>/ ${T('area')}</small></div></div>
 ${closed&&x.db?`<div class="note" id="pgClosed" role="note" style="margin-top:12px"><b>${esc(T('resClosed'))}</b> ${esc(T('resClosedNote'))}</div>`:''}
 <div class="mw"><div class="mwh"><span class="mwa">✦</span><div><b>Marwan</b><small>${T('advisor')}</small></div></div><div id="take"><p>${T('takeIntro')}</p><button class="btn" style="background:var(--btn);color:var(--btnink)" id="takeBtn">✦ ${T('takeBtn')}</button></div><div class="qs">${[1,2,3].map(n=>`<button class="mwq">${T('q'+n)}</button>`).join('')}</div></div>
 <h3>${T('about')}</h3><p>${x.desc?esc(x.desc).replace(/\n/g,'<br>'):x.db?T('noDescription'):desc(x)}</p>${x.db?'':`<p class="note">${T('noteS')}</p>`}
 ${am.length?`<h3>${T('feats')}</h3><div class="am">${am.map(a=>`<span>✓ ${AM[lang][a]}</span>`).join('')}</div>`:''}
 <h3>${T('locn')}</h3>${x.lat!=null&&x.lng!=null?`<div class="geomap" id="pgMap"></div><div class="loc">📍 ${esc(x.c[lang])}</div>`:`<div class="map"><svg viewBox="0 0 600 210" preserveAspectRatio="xMidYMid slice"><rect width="600" height="210" fill="#FFF4E6"/>${Array.from({length:10},(_,i)=>`<line x1="${i*70}" y1="0" x2="${i*70-60}" y2="210" stroke="#FFE2C4" stroke-width="10"/>`).join('')}<path d="M0 150 Q150 90 300 130 T600 90" stroke="#BFE6F0" stroke-width="26" fill="none"/><circle cx="300" cy="100" r="28" fill="#E55B00" opacity=".18"/><path d="M300 118 l-14 -26 a16 16 0 1 1 28 0z" fill="#E55B00"/><circle cx="300" cy="88" r="6" fill="#fff"/></svg><div>📍 ${esc(x.c[lang])}${x.db?'':` · ${T(x.db?'noPoint':'mapsoon')}`}</div></div>`}
 <h3>${T('seller')}</h3><div class="owner"><div style="width:48px;height:48px;border-radius:50%;background:var(--acc);color:var(--accink);display:grid;place-items:center;font-weight:800">${x.db&&x.seller?esc(x.seller.charAt(0).toUpperCase()):(x.demo?'@':'S')}</div><div><b>${own}</b>${x.sellerCompany&&x.sellerCompany.name?`<div class="loc">${esc(x.sellerCompany.name)}</div>`:''}${trust}</div></div>
 ${x.sellerCompany&&x.sellerCompany.name?`<div class="note" role="note" style="margin-top:10px">${coBadge(x)}<div style="margin-top:4px">${esc(T('coExplain'))}</div></div>`:''}</div>
 <aside class="pgside"><div class="buybox"><div class="price">${fmt(x.p)} <span>π</span></div>${buy}${msgBtn}<div class="note" style="margin:8px 0 12px">${x.db?(closed?`<b>${esc(T('resClosed'))}</b> ${esc(T('resClosedNote'))}`:`${T('resFee')} ${CFG.reserve} π · ${T('resNote')}`):T('sampleNote')}${CFG.demo?`<div class="note" style="margin-top:6px">${esc(T('demoPayNote'))}</div>`:''}</div><button class="btn" style="background:var(--acc);color:var(--accink)" id="askBtn">✦ ${T('askm')}</button>${x.db?`<button class="btn" style="background:none;color:var(--mut);font-size:13px" data-report="${id}">⚑ ${T('report')}</button>`:''}</div></aside></div>
 ${x.db?`<p class="note" style="margin:10px 0 0">${esc(T('refundPolicy'))}</p>`:''}
 <h3 class="serif" style="font-size:26px;margin:36px 0 14px">${T('similar')}</h3><div class="sim">${sim.map(v=>`<article class="card" data-id="${v.id}" tabindex="0" aria-label="${esc(v.t[lang])}"><div class="ph">${v.photos&&v.photos[0]?`<img src="${esc(v.photos[0])}" alt="${esc(v.t[lang])}" loading="lazy" >`:scene(v,400,260,'s'+id+'_'+v.id)}</div><div class="cb"><div class="price">${priceTag(v)}</div><h3>${esc(v.t[lang])}</h3><div class="loc">📍 ${esc(v.c[lang])}</div></div></article>`).join('')}</div></div>
 <div class="pgcta"><div class="price">${fmt(x.p)} <span>π</span></div><button class="ib ai" id="ctaAsk" aria-label="${T('askm')}">✦</button>${buy}${closed&&x.db?`<button class="btn" id="ctaMsg" hidden style="background:var(--acc);color:var(--accink)">${esc(T('msgSeller'))}</button>`:''}</div>`;
 const g=q=>$('pg').querySelector(q),trk=g('#trk'),th=[...$('pg').querySelectorAll('#thumbs button')],dir=document.documentElement.dir==='rtl'?-1:1;
 const sbBtn=g('#sampleBtn');if(sbBtn)sbBtn.onclick=()=>toast(T('sampleBuy'));
 const idx=()=>Math.round(Math.abs(trk.scrollLeft)/Math.max(trk.clientWidth,1)),to=i=>trk.scrollTo({left:dir*Math.max(0,Math.min(n-1,i))*trk.clientWidth,behavior:'smooth'});
 trk.addEventListener('scroll',()=>{const i=idx();g('#cnt').textContent=(i+1)+' / '+n;th.forEach((b,j)=>b.classList.toggle('on',j===i))},{passive:true});
 th.forEach(b=>b.onclick=()=>to(+b.dataset.i));g('#aP').onclick=()=>to(idx()-1);g('#aN').onclick=()=>to(idx()+1);
 trk.onclick=e=>{const sl=e.target.closest('.sl');if(sl)lbOpen(+sl.dataset.i)};
 g('#pgBack').onclick=()=>{if(window._fromCard)history.back();else{history.replaceState(null,'',location.pathname+location.search);route()}};
 g('#pgFav').onclick=e=>{favs.has(id)?favs.delete(id):favs.add(id);saveFavs();e.currentTarget.classList.toggle('on',favs.has(id));render()};
 g('#pgShare').onclick=async()=>{track('share',id);const u=x.db?location.origin+'/listing/'+encodeURIComponent(id):location.href;const data={title:x.t[lang]||x.t.en,url:u};try{if(navigator.share)await navigator.share(data);else if(!navigator.clipboard||!navigator.clipboard.writeText)throw new Error('no clipboard');else{await navigator.clipboard.writeText(u);toast(T('copied'))}}catch(e){showLink(u)}};
 const lp=x.demo?{listing:{title:x.t.en,city:x.c.en,type:x.ty,price_pi:x.p,beds:x.b,area:x.a}}:{};
 g('#takeBtn').onclick=async e=>{const b=e.currentTarget;b.disabled=true;b.textContent=T('thinking');const t=await aiCall({listingId:id,mode:'take',...lp});g('#take').innerHTML='<p>'+fmtAI(t)+'</p><p class="note">'+T('disc')+'</p>'};
 $('pg').querySelectorAll('.mwq').forEach(b=>b.onclick=()=>openAsk(id,b.textContent,lp));
 [g('#askBtn'),g('#ctaAsk')].forEach(b=>b&&(b.onclick=()=>openAsk(id,'',lp)));
 // Closed reservations: the only seller conversation a buyer can have here is one they already have, so it is
 // looked up once and the button appears only when that thread exists. A failed lookup shows nothing, never an error.
 if(closed&&x.db&&user)api('/api/my?what=reservations').then(d=>{const r=(d.reservations||[]).find(v=>String((v.listing||{}).id)===String(id));
  if(!r)return;[g('#pgMsg'),g('#ctaMsg')].forEach(b=>{if(b){b.hidden=false;b.onclick=()=>openThread(r.id)}})}).catch(()=>{});
 $('pg').querySelectorAll('.sim .card').forEach(c=>{c.onclick=()=>{location.hash='p'+c.dataset.id};c.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();location.hash='p'+c.dataset.id}}});
 drawDetailMap(x);if(x.db)track('view',id);
 $('pg').classList.add('on');document.body.style.overflow='hidden';$('pg').scrollTop=0;try{g('#pgBack').focus({preventScroll:true})}catch(e){}}
async function aiCall(b){track('ask_marwan',b&&b.listingId);const c=new AbortController(),tm=setTimeout(()=>c.abort(),32000);try{const r=await fetch('/api/ai',{...J({...b,lang}),signal:c.signal});let d=null;try{d=await r.json()}catch(e){}return (d&&d.text)||`${T('err')} (HTTP ${r.status})`}catch(e){return e.name==='AbortError'?T('slow'):T('err')}finally{clearTimeout(tm)}}
let askCtx=null;
function openAsk(id,q,lp){const x=L.find(v=>v.id===id);if(!x)return;askCtx={id,lp:lp||{}};$('askT').textContent=x.t[lang];$('askQ').placeholder=T('askph');$('askD').textContent=T('disc');
 chat.ask=[];$('askLog').innerHTML=`<div class="m a">${T('askhi')}</div>`;$('askSug').innerHTML=[1,2,3].map(n=>`<button>${T('q'+n)}</button>`).join('');$('askd').showModal();if(q)askSend(q)}
async function askSend(q){q=(q||'').trim();if(!q||!askCtx)return;const lg=$('askLog');$('askQ').value='';
 lg.innerHTML+=`<div class="m u">${esc(q)}</div><div class="m a" id="askWait">${T('thinking')}</div>`;lg.scrollTop=1e9;
 const hist=chat.ask.slice(-6);chat.ask.push({r:'user',t:q});
 const t=await aiCall({q,listingId:askCtx.id,history:hist,...askCtx.lp});const w=$('askWait');if(w){w.removeAttribute('id');w.innerHTML=fmtAI(t);if(aiOK(t))chat.ask.push({r:'assistant',t});else chat.ask.pop()}else chat.ask.pop();lg.scrollTop=1e9}
$('askNew').onclick=()=>{if(askCtx){chat.ask=[];$('askLog').innerHTML=`<div class="m a">${T('askhi')}</div>`;toast(T('newok'))}};
$('askSend').onclick=()=>askSend($('askQ').value);$('askQ').onkeydown=e=>{if(e.key==='Enter')askSend(e.target.value)};
$('askSug').onclick=e=>{if(e.target.tagName==='BUTTON')askSend(e.target.textContent)};
// A suspended account is told why, wherever it tries to write. Not part of the console: the dashboards use it.
function susBlocked(){if(me&&me.suspended){toast(T('susBody'));return true}return false}
function susBanner(){
 if(!me||!me.suspended)return '';
 // CFG stores it as `contact`, not contact_email
 const contact=(CFG&&CFG.contact)?`<div class="loc"><bdi dir="ltr">${esc(CFG.contact)}</bdi></div>`:'';
 return `<div class="warn" role="status" style="margin:0 0 14px"><b>${esc(T('susTitle'))}</b><div>${esc(T('susBody'))}</div>${contact?`<small>${esc(T('susContact'))}</small>${contact}`:''}</div>`;
}

function hidePg(){const lf=window._lastFocus;window._lastFocus=null;window.curPg=null;window._fromCard=false;$('pg').classList.remove('on');$('lb').classList.remove('on');document.body.style.overflow='';try{if(lf&&document.body.contains(lf))lf.focus({preventScroll:true})}catch(e){}}
function route(){
 const h=location.hash,m=/^#p([\w-]+)$/.exec(h),am=/^#admin(?:\/([a-z]+))?$/.exec(h);
 if(am){hidePg();closeDash();return openAdmin(am[1]||'overview')}
 closeAdm();
 if(h==='#dash'){hidePg();return openDash()}
 closeDash();
 const f=filtersFromHash(h);
 if(f){
  // Applied once per address: the search repaints and routes again, so re-applying would search forever.
  if(h!==hashApplied){hashApplied=h;hidePg();applyFilters(f)}
  return}
 hashApplied=null;
 if(m)showPg(m[1]);else hidePg()}
addEventListener('hashchange',route);
// A shared link is /listing/<uuid>: the server already put that listing's own title and preview in the head, and the
// page opens it here. The path stays the address a visitor shares; the hash only carries it to the router.
{const m=/^\/listing\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i.exec(location.pathname);
 if(m){try{history.replaceState(null,'',location.pathname+'#p'+m[1])}catch(e){}showPg(m[1])}}

/* Maps. Leaflet is vendored under /vendor/leaflet (no CDN) and the tiles come from OpenStreetMap with their
   attribution, which is the condition for using them. Nothing is fetched until a map is actually shown, and the
   tile request carries only the tile coordinates: no key, no user id, no listing id. */
const TILES='https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTR='© OpenStreetMap contributors';
let leafletP=null,LEAF=null;
function loadLeaflet(){
 if(LEAF)return Promise.resolve(LEAF);
 if(leafletP)return leafletP;
 leafletP=new Promise((ok,no)=>{
  if(!document.querySelector('link[data-leaflet]')){const c=document.createElement('link');c.rel='stylesheet';c.href='/vendor/leaflet/leaflet.css';c.setAttribute('data-leaflet','1');document.head.appendChild(c)}
  const sc=document.createElement('script');sc.src='/vendor/leaflet/leaflet.js';sc.async=true;
  sc.onload=()=>{LEAF=window.L;ok(LEAF)};
  sc.onerror=()=>{leafletP=null;no(new Error('leaflet'))};
  document.head.appendChild(sc);
 });
 return leafletP;
}
function tiles(map,onFail){
 // The credit stays visible, as the tile terms require, and it is text: the app never sends anyone to another
 // site. Leaflet's own control adds a "Leaflet" link to leafletjs.com by default, so its prefix is switched off
 // before the first tile is added, and the attribution string above carries no markup.
 if(map&&map.attributionControl)map.attributionControl.setPrefix(false);
 const lyr=LEAF.tileLayer(TILES,{maxZoom:19,attribution:TILE_ATTR});let failed=false;lyr.on('tileerror',()=>{if(failed)return;failed=true;if(onFail)onFail()});return lyr.addTo(map)}
const lastPoint=()=>{try{const v=JSON.parse(localStorage.getItem('fs-lastpoint')||'null');return Array.isArray(v)&&v.length===2&&isFinite(v[0])&&isFinite(v[1])?v:null}catch(e){return null}};
const savePoint=(a,b)=>{try{localStorage.setItem('fs-lastpoint',JSON.stringify([a,b]))}catch(e){}};
let pmap=null,pmark=null;
async function initPicker(){
 const box=$('sMap');if(!box)return;
 let L2;try{L2=await loadLeaflet()}catch(e){$('sGeoStat').textContent=T('geoFail');return}
 if(pmap){try{pmap.remove()}catch(e){}pmap=null;pmark=null}
 pmap=L2.map(box,{scrollWheelZoom:true});
 tiles(pmap,()=>{const st=$('sGeoStat');if(st&&!st.textContent.trim())st.textContent=T('geoFail')});
 const put=(a,b)=>{ed.lat=a;ed.lng=b;savePoint(a,b);if(!pmark)pmark=L2.marker([a,b]).addTo(pmap);else pmark.setLatLng([a,b]);$('sGeoClear').hidden=false;$('sGeoStat').textContent=T('geoSet')+' · '+a.toFixed(5)+', '+b.toFixed(5)};
 pmap.on('click',e=>put(+e.latlng.lat.toFixed(6),+e.latlng.lng.toFixed(6)));
 if(ed.lat!=null&&ed.lng!=null){pmap.setView([ed.lat,ed.lng],14);put(ed.lat,ed.lng)}
 else{const lp=lastPoint();pmap.setView(lp||[26,30],lp?10:2)}
 setTimeout(()=>{try{pmap.invalidateSize()}catch(e){}},150);
}
$('sGeoClear').onclick=()=>{ed.lat=null;ed.lng=null;if(pmark&&pmap){try{pmap.removeLayer(pmark)}catch(e){}}pmark=null;$('sGeoClear').hidden=true;$('sGeoStat').textContent=T('geoOpt')};
async function drawDetailMap(x){
 const box=$('pg').querySelector('#pgMap');if(!box||x.lat==null||x.lng==null)return;
 // A map that cannot load says so. Removing the box left the Location section empty, which reads as "this home has
 // no map" rather than "the map failed", and those are not the same thing. The picker on the sell form already
 // says it; this is the same sentence for the same reason.
 const say=()=>{if(!box.isConnected)return;box.classList.add('geomapfail');box.textContent=T('mapFail')};
 let L2;try{L2=await loadLeaflet()}catch(e){say();return}
 if(!document.body.contains(box))return;
 const m=L2.map(box,{scrollWheelZoom:false});
 tiles(m,say);
 L2.marker([x.lat,x.lng]).addTo(m);
 m.setView([x.lat,x.lng],14);
 setTimeout(()=>{try{m.invalidateSize()}catch(e){}},150);
}

/* Funnel events. Batched, sent once the batch is full or the page has been quiet for a few seconds, and every
   failure is ignored: analytics is never allowed to be the reason something a person did fails. The session here is
   a bearer token and navigator.sendBeacon cannot set a header, so a keepalive fetch is the beacon equivalent that can
   authenticate; a plain beacon is the last resort for a page that is being torn down without a token. */
const evq=[];let evT=null;
function track(name,listingId){
 try{
  if(!user||!CFG.db||!name)return;
  evq.push({name,listing_id:listingId?String(listingId):null});
  if(evq.length>=10)return flushEvents();
  if(!evT)evT=setTimeout(flushEvents,5000);
 }catch(e){}
}
function flushEvents(){
 try{
  clearTimeout(evT);evT=null;
  if(!evq.length)return;
  const batch=evq.splice(0,10);
  const body=JSON.stringify({action:'event',events:batch});
  const h={'Content-Type':'application/json'};
  if(A.token)h.Authorization='Bearer '+A.token;
  fetch('/api/my',{method:'POST',keepalive:true,headers:h,body}).catch(()=>{});
  if(!A.token&&navigator.sendBeacon){try{navigator.sendBeacon('/api/my',new Blob([body],{type:'application/json'}))}catch(e){}}
 }catch(e){}
}
addEventListener('pagehide',flushEvents);

/* Saved searches and alerts (T11). Pi Browser has no push channel, so an alert is a number the page reads when it
   opens and when the panel opens: live listings matching a saved filter set that appeared since the person last
   looked. Opening a saved search marks it seen; deleting one asks the server, which scopes the delete to the caller. */
let alertData={alerts:[],total:0};
const alertTotal=()=>Number(alertData.total)||0;
const SAVE_SORT={feat:'newest',pa:'price_asc',pd:'price_desc',ar:'newest'};
function currentFilters(){
 const f=textFilters();
 const t=$('t').value||cat;if(t)f.type=t;
 const max=+$('p').value;if(max)f.max_price=String(max);
 const beds=+$('bedsF').value||0;if(beds)f.beds=String(beds);
 const srt=SAVE_SORT[sortBy]||'newest';if(srt!=='newest')f.sort=srt;
 return f;
}
// A proper noun reads as one on the person's own screen, even when they typed it in lower case. Display only: the
// stored filter keeps exactly the characters they entered, so the search still matches what they meant.
const titleCase=v=>String(v).replace(/\S+/g,w=>w.charAt(0).toUpperCase()+w.slice(1));
function describeFilters(f){
 const parts=[];
 if(f.city)parts.push(titleCase(f.city));
 if(f.type)parts.push(T(f.type));
 // U+2264 is bidi-mirrored: in an Arabic run it renders as U+2265, which would say "900 or more" when the filter
 // means "900 or less". Arabic says it in words instead, so no font, isolate or direction can flip the meaning.
 if(f.max_price)parts.push(lang==='ar'?'حتى \u2066'+fmt(f.max_price)+' π\u2069':'≤ \u2066'+fmt(f.max_price)+' π\u2069');
 if(f.beds)parts.push('\u2066'+f.beds+'+\u2069 '+T('beds'));
 if(f.bbox)parts.push(T('alertsArea'));
 if(f.q)parts.push('“'+f.q+'”');
 return parts.length?parts.join(' · '):T('alertsAny');
}
// a clipboard that refuses shows the link instead of doing nothing
function showLink(u){
 let d=$('linkd');
 if(!d){d=document.createElement('dialog');d.id='linkd';d.style.width='min(460px,94vw)';d.style.padding='20px';
  d.innerHTML=`<button class="x" aria-label="${T('close')}" data-al="close">✕</button><b style="display:block;margin:0 0 12px;padding-inline-end:28px">${esc(T('share'))}</b><textarea id="linkIn" readonly rows="2" dir="ltr" style="width:100%;box-sizing:border-box;resize:none;word-break:break-all;font:inherit;font-size:13px"></textarea><p class="note" style="margin:10px 0 0">${esc(T('copied'))}</p>`;
  document.body.appendChild(d)}
 const i=d.querySelector('#linkIn');i.value=u;d.showModal();try{i.focus();i.select()}catch(e){}}
function syncSaveButton(){const b=$('saveSearch');if(!b)return;b.hidden=!(CFG.db&&user);b.textContent=T('saveSearch')}
async function refreshAlerts(){
 if(!user||!CFG.db){alertData={alerts:[],total:0};syncSaveButton();return}
 try{const d=await api('/api/my?what=alerts');alertData={alerts:(d&&d.alerts)||[],total:(d&&d.total)||0}}catch(e){return}
 syncSaveButton();
}
async function saveCurrentSearch(){
 if(!user)return toast(T('login1'));
 const f=currentFilters();
 if(!Object.keys(f).length)return toast(T('saveSearchEmpty'));
 try{
  if(susBlocked())return;
  const r=await api('/api/my',{method:'POST',body:{action:'search-save',filters:f}});
  toast(r&&r.saved?T('savedSearchOk'):T('savedSearchAgain'));
  await refreshAlerts();
 }catch(e){toast(e.status===409?T('saveSearchFull'):e.status===400?T('saveSearchBad'):T('err'))}
}
function applyFilters(f){
 $('q').value=f.q||f.city||'';
 savedText={value:$('q').value,filters:{...(f.q?{q:f.q}:{}),...(f.city?{city:f.city}:{})}};
 // The controls are the truth: a value they cannot show is neither sent nor kept in the address, so the link and the
 // list never disagree. The chips say what the type select says.
 $('t').value=f.type||'';cat=$('t').value||'';
 $('p').value=f.max_price||'';
 $('bedsF').value=f.beds||'';
 if($('availF'))$('availF').checked=f.available==='1';
 if($('chips'))[...$('chips').children].forEach(b=>b.classList.toggle('on',(b.dataset.k||'')===cat));
 sortBy=f.sort==='price_asc'?'pa':f.sort==='price_desc'?'pd':f.sort==='area'?'ar':'feat';
 if($('sort'))$('sort').value=sortBy;
 onlyFav=false;if(CFG.db)reloadListings();else render();$('browse').scrollIntoView({behavior:'smooth'});
}
async function markSeen(id){
 try{await api('/api/my',{method:'POST',body:{action:'search-seen',id}})}catch(e){return}
 await refreshAlerts();
}
function renderAlerts(){
 const list=alertData.alerts||[];
 $('alTitle').textContent=T('alertsTitle');
 $('alList').innerHTML=list.length?list.map(a=>`<div class="alrow"><div><b>${esc(describeFilters(a.filters||{}))}</b><div class="loc">${a.count?`<span class="abadge">${a.count}</span>${esc(T('alertsNew'))}`:esc(T('alertsNoneNew'))}</div></div><div class="alact"><button class="ncb" data-open="${a.id}">${esc(T('alertsOpen'))}</button><button class="ncb" data-del="${a.id}" aria-label="${esc(T('alertsDelete'))}">✕</button></div></div>`).join(''):`<p class="note">${esc(T('alertsEmpty'))}</p>`;
}
async function openAlerts(){
 if(!user)return toast(T('login1'));
 $('alTitle').textContent=T('alertsTitle');
 $('alList').innerHTML=`<p class="note">${esc(T('alertsLoading'))}</p>`;
 $('alertsd').showModal();
 await refreshAlerts();
 renderAlerts();
}
$('alList').onclick=async e=>{
 const open=e.target.closest('[data-open]'),del=e.target.closest('[data-del]');
 if(open){
  const a=(alertData.alerts||[]).find(x=>String(x.id)===String(open.dataset.open));
  if(!a)return;
  $('alertsd').close();applyFilters(a.filters||{});markSeen(a.id);return;
 }
 if(del){
  // arm, then confirm: every other destructive control asks twice
  if(del.dataset.armed!=='1'){del.dataset.armed='1';del.textContent=T('admConfirm');del.setAttribute('aria-label',T('alertsDelete'));setTimeout(()=>{if(del.dataset.armed==='1'){delete del.dataset.armed;del.textContent='✕'}},4000);return}
  delete del.dataset.armed;
  try{await api('/api/my',{method:'POST',body:{action:'search-delete',id:del.dataset.del}});toast(T('alertsDeleted'));await refreshAlerts();renderAlerts()}
  catch(er){toast(er.status===404?T('alertsDeleted'):T('err'))}
 }
};
$('saveSearch').onclick=()=>saveCurrentSearch();

/* Account sheet */
function openAcc(){
 $('accb').innerHTML=`<div style="display:flex;gap:14px;align-items:center"><div style="width:56px;height:56px;border-radius:50%;background:var(--acc);color:var(--accink);display:grid;place-items:center;font-size:24px;font-weight:800">${user?esc(user.username.charAt(0).toUpperCase()):'π'}</div><div><b style="font-size:19px">${user?'@'+esc(user.username):T('guest')}</b><div class="loc" style="margin-top:3px">${user?T('conn'):T('notconn')}</div></div></div>
 ${user?'':`<button class="btn" style="background:var(--btn);color:var(--btnink)" id="aLogin">π ${T('signin')}</button>`}
 ${CFG.demo&&!user?`<div class="dsec" style="margin:18px 0 6px;padding:0"><h2 style="font-size:18px">${esc(T('demoTitle'))}</h2></div><div class="rows"><button class="row" id="dBuyer"><span>🛒 ${esc(T('demoBuyer'))}</span><b>›</b></button><button class="row" id="dSeller"><span>🏷 ${esc(T('demoSeller'))}</span><b>›</b></button><button class="row" id="dCompany"><span>🏢 ${esc(T('demoCompany'))}</span><b>›</b></button></div><div class="note" style="margin:-6px 0 14px">${esc(T('demoNote'))}</div>`:''}
 <div class="rows"><button class="row" id="aSaved"><span>♥ ${T('saved')}</span><b>${favs.size}</b></button><button class="row" id="aSell"><span>🏷 ${T('sell')}</span><b>›</b></button>${CFG.db&&user?`<button class="row" id="aMine"><span>🏠 ${T('dash')}</span><b>${esc(roleShort())} ›</b></button>${me&&me.admin?`<button class="row" id="aAdmin"><span>⚙ ${esc(T('admConsole'))}</span><b>›</b></button>`:''}<button class="row" id="aRole"><span><svg class="ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="12" cy="8" r="3.6"/><path d="M4.8 20.4c.6-3.6 3.6-5.4 7.2-5.4s6.6 1.8 7.2 5.4"/></svg> ${T('roleLabel')}</span><b>${esc(roleShort())} ›</b></button>`:''}
 ${CFG.db&&user?`<button class="row" id="aAlerts"><span><svg class="ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 2 6H4c.5-.5 2-2 2-6z"/><path d="M10 19a2 2 0 0 0 4 0"/></svg> ${T('alerts')}</span><b>${alertTotal()?`<span class="abadge">${alertTotal()}</span>`:''}›</b></button>`:''}${CFG.db&&user?`<button class="row" id="aExport"><span>⤓ ${T('expBtn')}</span><b>›</b></button>`:''}<button class="row" id="aLang"><span><svg class="ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.4"/><path d="M3.6 12h16.8M12 3.6c2.6 2.6 2.6 14.2 0 16.8M12 3.6c-2.6 2.6-2.6 14.2 0 16.8"/></svg> ${T('lang')}</span><b>${lang==='ar'?'English':'العربية'}</b></button><button class="row" id="aTheme"><span>🌓 ${T('theme')}</span><b>${theme==='dark'?'<svg class="icv" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.4v2.4M12 19.2v2.4M2.4 12h2.4M19.2 12h2.4M5.2 5.2l1.7 1.7M17.1 17.1l1.7 1.7M18.8 5.2l-1.7 1.7M6.9 17.1l-1.7 1.7"/></svg>':'<svg class="icv" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20.4 14.6A8.6 8.6 0 0 1 9.4 3.6a8.4 8.4 0 1 0 11 11z"/></svg>'}</b></button></div>
 ${user?`<button class="btn dngr-b" id="aOut">${T('signout')}</button>`:''}${CFG.db&&user?`<button class="btn dngr" id="aDelete">${T('delBtn')}</button>`:''}<div class="note" style="text-align:center;margin:14px 0 8px"><a href="/privacy" style="text-decoration:underline;color:inherit">${T('privacy')}</a> · <a href="/terms" style="text-decoration:underline;color:inherit">${T('terms')}</a> · v2.0</div><button class="btn" style="background:var(--sec);color:var(--ink)" data-al="close">${T('close')}</button>`;
 const g=id=>$(id);
 if(g('aLogin'))g('aLogin').onclick=()=>{$('acc').close();$('login').click()};
 [['dBuyer','buyer'],['dSeller','seller'],['dCompany','company']].forEach(([id,role])=>{const b=g(id);if(b)b.onclick=()=>{$('acc').close();demoIn(role)}});
 g('aSaved').onclick=()=>{$('acc').close();onlyFav=true;render();if(!favs.size)toast(T('nosaved'));mark('saved');$('browse').scrollIntoView({behavior:'smooth'})};
 g('aSell').onclick=()=>{$('acc').close();openSell()};
 if(g('aMine'))g('aMine').onclick=()=>{$('acc').close();goDash()};
 if(g('aAdmin'))g('aAdmin').onclick=()=>{$('acc').close();window._fromAdm=true;location.hash='#admin/overview'};
 if(g('aRole'))g('aRole').onclick=()=>{$('acc').close();openRolePicker()};
 if(g('aOut'))g('aOut').onclick=()=>{$('acc').close();signOut()};
 if(g('aAlerts'))g('aAlerts').onclick=()=>{$('acc').close();openAlerts()};
 if(g('aExport'))g('aExport').onclick=()=>exportMine();
 if(g('aDelete'))g('aDelete').onclick=()=>{$('acc').close();openDelete()};
 g('aLang').onclick=()=>{$('lang').click();openAcc()};
 g('aTheme').onclick=()=>{$('theme').click();openAcc()};
 $('acc').showModal()}

/* Export and deletion. Both act on the signed-in account and nothing else: the request carries no account id, and
   the server takes the account from the session. Deletion asks the person to type their own username, and the server
   checks it again against that same session, so a mistyped or borrowed word cannot remove an account. */
async function exportMine(){
 try{
  const d=await api('/api/my?what=export');
  const blob=new Blob([JSON.stringify(d,null,2)],{type:'application/json'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download='forsale-account-'+new Date().toISOString().slice(0,10)+'.json';
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  toast(T('expOk'));
 }catch(e){toast(T('expErr'))}
}
function openDelete(){
 const b=$('delb');
 b.innerHTML=`<h2 style="font-size:24px;margin-bottom:8px">${T('delTitle')}</h2>
  <p class="loc" style="line-height:1.6;margin-bottom:10px">${T('delSub')}</p>
  <ul class="loc" style="line-height:1.6;margin:0 0 14px;padding-inline-start:18px"><li>${T('delL1')}</li><li>${T('delL2')}</li><li>${T('delL3')}</li></ul>
  <div class="addteam"><input id="delIn" autocomplete="off" maxlength="64" placeholder="${esc(T('delPh'))}"></div>
  <button class="btn dngr-b" id="delGo">${T('delGo')}</button>
  <button class="btn" style="background:var(--sec);color:var(--ink)" data-al="close">${T('cancelB')}</button>
  <p class="note" id="delErr" hidden></p>`;
 const go=$('delGo'),inp=$('delIn'),err=$('delErr');
 const say=m=>{err.hidden=!m;err.textContent=m||''};
 const want=String((user&&user.username)||'');
 inp.oninput=()=>say('');
 inp.onkeydown=e=>{if(e.key==='Enter')go.click()};
 go.onclick=async()=>{
  const typed=inp.value.replace(/\s+/g,' ').trim();
  if(!typed||typed!==want){say(T('delNeed'));inp.focus();return}
  go.disabled=true;const was=go.textContent;go.textContent=T('delBusy');say('');
  try{
   await api('/api/my',{method:'POST',body:{action:'delete-account',confirm:typed}});
   $('deld').close();signOut();toast(T('delOk'));
  }catch(e){
   go.disabled=false;go.textContent=was;
   say(e.status===409?T('delBlocked'):e.status===400?T('delNeed'):T('delFail'));
  }
 };
 $('deld').showModal();inp.focus();
}
document.querySelectorAll('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target===d)d.close()}));

/* AI */
const aiOK=t=>!t.startsWith(T('err'))&&t!==T('slow');
function newMainChat(quiet){chat.main=[];$('log').innerHTML=`<div class="m a">${T('hi')}</div>`;if(!quiet)toast(T('newok'))}
async function ask(q){if(!q||window._busy)return;window._busy=true;const lg=$('log');lg.innerHTML+=`<div class="m u">${esc(q)}</div><div class="m a" id="logWait">${T('thinking')}</div>`;$('aq').value='';lg.scrollTop=1e9;
 const hist=chat.main.slice(-6);chat.main.push({r:'user',t:q});
 try{const t=await aiCall({q,history:hist});const w=$('logWait');if(w){w.removeAttribute('id');w.innerHTML=fmtAI(t);if(aiOK(t))chat.main.push({r:'assistant',t});else chat.main.pop()}else chat.main.pop()}finally{window._busy=false}lg.scrollTop=1e9}
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
function voice(btn,input,done){if(!SR){toast(T('novoice'));return}const r=new SR();r.lang=lang==='ar'?'ar-EG':'en-US';r.interimResults=false;r.maxAlternatives=1;btn.classList.add('rec');
 r.onresult=e=>{input.value=e.results[0][0].transcript;done&&done()};r.onend=()=>btn.classList.remove('rec');r.onerror=()=>{btn.classList.remove('rec');toast(T('novoice'))};try{r.start()}catch(e){btn.classList.remove('rec')}}
$('micQ').onclick=()=>voice($('micQ'),$('q'),()=>{$('q').dispatchEvent(new Event('input'));$('browse').scrollIntoView({behavior:'smooth'})});
$('micA').onclick=()=>voice($('micA'),$('aq'),()=>ask($('aq').value.trim()));
if(!SR){$('micQ').hidden=true;$('micA').hidden=true}
$('chatNew').onclick=()=>newMainChat();
$('send').onclick=()=>ask($('aq').value.trim());
$('aq').onkeydown=e=>{if(e.key==='Enter')ask(e.target.value.trim())};
$('sug').onclick=e=>{if(e.target.tagName==='BUTTON')ask(e.target.textContent)};
const tabBtns=document.querySelectorAll('#tabs button');
const mark=k=>tabBtns.forEach(b=>b.classList.toggle('on',b.dataset.go===k));
$('tabs').onclick=e=>{const b=e.target.closest('button');if(!b)return;const k=b.dataset.go,go=(id)=>$(id).scrollIntoView({behavior:'smooth'});
 if(k==='home'){onlyFav=false;render();scrollTo({top:0,behavior:'smooth'})}
 else if(k==='explore'){onlyFav=false;render();go('browse')}
 else if(k==='ai'){go('chat')}
 else if(k==='saved'){onlyFav=true;render();if(!favs.size)toast(T('nosaved'));go('browse')}
 else if(k==='acct'){openAcc()}
 if(k!=='acct')mark(k)};
addEventListener('scroll',()=>{if(onlyFav)return;const a=$('ai').getBoundingClientRect().top,b=$('browse').getBoundingClientRect().top;mark(a<innerHeight*.5?'ai':b<innerHeight*.5?'explore':'home')},{passive:true});
mark('home');
if(/PiBrowser|; wv\)/i.test(navigator.userAgent))document.documentElement.style.setProperty('--sb','44px');
setTheme(theme);applyLang();route();
