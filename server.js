const fs = require('fs');
const logStream = fs.createWriteStream('./app.log', { flags: 'a' });
const originalStdoutWrite = process.stdout.write.bind(process.stdout);
const originalStderrWrite = process.stderr.write.bind(process.stderr);

process.stdout.write = (chunk, encoding, callback) => {
  logStream.write(chunk, encoding);
  return originalStdoutWrite(chunk, encoding, callback);
};

process.stderr.write = (chunk, encoding, callback) => {
  logStream.write(chunk, encoding);
  return originalStderrWrite(chunk, encoding, callback);
};

require('dotenv').config();
const PREFIX_SERVER = process.env.PREFIX_SERVER || '/api';

const http = require('http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { Server } = require('socket.io');
const { success } = require('./helpers/response');
const authRoutes = require('./modules/auth/auth.route');
const clientAuthRoutes = require('./modules/client-auth/client-auth.route');
const masterRoutes = require('./modules/master/master.route');
const ticketCategoriesRoutes = require('./modules/ticket-categories/ticket-categories.route');
const productMasterRoutes = require('./modules/product-master/product-master.route');
const clientRoutes = require('./modules/client/client.route');
const projectRoutes = require('./modules/project/project.route');
const ticketRoutes = require('./modules/ticket/ticket.route');
const caseRoutes = require('./modules/cases/case.route');
// Client Portal (ng18-client) - separate REST API under /client-portal/*
const clientPortalCaseRoutes = require('./modules-clients/cases/case.route');
const clientPortalChangeRequestRoutes = require('./modules-clients/change-requests/change-request.route');
const clientPortalProjectRoutes = require('./modules-clients/projects/project.route');
const clientPortalTicketBalanceRoutes = require('./modules-clients/ticket-balance/ticket-balance.route');
const clientPortalClientTicketRoutes = require('./modules-clients/client-ticket/client-ticket.route');
const clientPortalRatingRoutes = require('./modules-clients/rating/rating.route');
const clientPortalMasterRoutes = require('./modules-clients/master/master.route');
const clientPortalTicketCategoriesRoutes = require('./modules-clients/ticket-categories/ticket-categories.route'); 
const changeRequestRoutes = require('./modules/change-requests/change-request.route');
const homeRoutes = require('./modules/home/home.route');
const ratingRoutes = require('./modules/rating/rating.route');
const userRoutes = require('./modules/user/user.route');
const userLoginHistoryRoutes = require('./modules/user-login-history/user-login-history.route');
const ticketBalanceRoutes = require('./modules/ticket-balance/ticket-balance.route');
const templateRoutes = require('./modules/template/template.route');
const adminReportRoutes = require('./modules/admin-report/admin-report.route');
const clientTicketRoutes = require('./modules/client-ticket/client-ticket.route');
const verificationRoutes = require('./modules/verification/verification.route');
const checklistRoutes = require('./modules/checklist/checklist.route');
const attendanceRoutes = require('./modules/attendance/attendance.route');
// Master data attendance_* — masing-masing modul/controller terpisah.
const attendanceGroupRoutes = require('./modules/attendance-group/attendance-group.route');
const attendanceGroupMemberRoutes = require('./modules/attendance-group-member/attendance-group-member.route');
const attendanceGroupScheduleRoutes = require('./modules/attendance-group-schedule/attendance-group-schedule.route');
const attendancePeriodRoutes = require('./modules/attendance-period/attendance-period.route');
const attendanceReasonRoutes = require('./modules/attendance-reason/attendance-reason.route');
// Master data hari libur nasional / cuti bersama (tabel `holiday`).
const holidayRoutes = require('./modules/holiday/holiday.route');
// Warning attendance (tabel `attendance_warning`) — dibaca admin, diisi app mobile (nyusul).
const attendanceWarningRoutes = require('./modules/attendance-warning/attendance-warning.route');
const globalSettingRoutes = require('./modules/global-setting/global-setting.route');
// Leave request (tabel `leave_request`) — list + detail + create + approve/reject.
const leaveRequestRoutes = require('./modules/leave-request/leave-request.route');
// Saldo cuti (tabel `leave_balance_ledger`) — baca saldo per user/tahun.
const leaveBalanceRoutes = require('./modules/leave-balance/leave-balance.route');
const errorHandler = require('./middlewares/errorHandler');
const { testConnection } = require('./config/db');
const path = require('path'); 
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
  },
});

// Auto-create uploads folder
const uploadDir = path.join(__dirname, 'uploads');     // ← tambah
if (!fs.existsSync(uploadDir)) {                       // ← tambah
  fs.mkdirSync(uploadDir, { recursive: true });        // ← tambah
}     

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ limit: '25mb', extended: true }));

// Tambahkan ini khusus untuk folder uploads
app.use(`${PREFIX_SERVER}/uploads`, (req, res, next) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
});
app.use(`${PREFIX_SERVER}/uploads`, express.static(uploadDir));

app.get(`${PREFIX_SERVER}`, (req, res) => {
  res.json(success('Server is running', { uptime: process.uptime() }));
});
 
app.use(`${PREFIX_SERVER}/auth`, authRoutes);
app.use(`${PREFIX_SERVER}/client-auth`, clientAuthRoutes);
app.use(`${PREFIX_SERVER}/master`, masterRoutes);
app.use(`${PREFIX_SERVER}/ticket-categories`, ticketCategoriesRoutes);
app.use(`${PREFIX_SERVER}/product-master`, productMasterRoutes);
app.use(`${PREFIX_SERVER}/client`, clientRoutes);
app.use(`${PREFIX_SERVER}/project`, projectRoutes); 
app.use(`${PREFIX_SERVER}/ticket`, ticketRoutes);
app.use(`${PREFIX_SERVER}/cases`, caseRoutes); 
app.use(`${PREFIX_SERVER}/change-requests`, changeRequestRoutes);
app.use(`${PREFIX_SERVER}/rating`, ratingRoutes);
app.use(`${PREFIX_SERVER}/user`, userRoutes);
app.use(`${PREFIX_SERVER}/user-login-history`, userLoginHistoryRoutes);
app.use(`${PREFIX_SERVER}/ticket-balance`, ticketBalanceRoutes);
app.use(`${PREFIX_SERVER}/template`, templateRoutes);
app.use(`${PREFIX_SERVER}/adminReport`, adminReportRoutes);
app.use(`${PREFIX_SERVER}/client-ticket`, clientTicketRoutes);
app.use(`${PREFIX_SERVER}/verification`, verificationRoutes);
app.use(`${PREFIX_SERVER}/checklist`, checklistRoutes);
app.use(`${PREFIX_SERVER}/attendance`, attendanceRoutes);
app.use(`${PREFIX_SERVER}/attendance-group`, attendanceGroupRoutes);
app.use(`${PREFIX_SERVER}/attendance-group-member`, attendanceGroupMemberRoutes);
app.use(`${PREFIX_SERVER}/attendance-group-schedule`, attendanceGroupScheduleRoutes);
app.use(`${PREFIX_SERVER}/attendance-period`, attendancePeriodRoutes);
app.use(`${PREFIX_SERVER}/attendance-reason`, attendanceReasonRoutes);
app.use(`${PREFIX_SERVER}/holiday`, holidayRoutes);
app.use(`${PREFIX_SERVER}/attendance-warning`, attendanceWarningRoutes);
app.use(`${PREFIX_SERVER}/global-setting`, globalSettingRoutes);
app.use(`${PREFIX_SERVER}/leave-request`, leaveRequestRoutes);
app.use(`${PREFIX_SERVER}/leave-balance`, leaveBalanceRoutes);
app.use(`${PREFIX_SERVER}/home`, homeRoutes);


app.use(`${PREFIX_SERVER}/client-portal/cases`, clientPortalCaseRoutes);
app.use(`${PREFIX_SERVER}/client-portal/change-requests`, clientPortalChangeRequestRoutes);
app.use(`${PREFIX_SERVER}/client-portal/projects`, clientPortalProjectRoutes);
app.use(`${PREFIX_SERVER}/client-portal/ticket-balance`, clientPortalTicketBalanceRoutes);
app.use(`${PREFIX_SERVER}/client-portal/client-ticket`, clientPortalClientTicketRoutes);
app.use(`${PREFIX_SERVER}/client-portal/rating`, clientPortalRatingRoutes);
app.use(`${PREFIX_SERVER}/client-portal/master`, clientPortalMasterRoutes);
app.use(`${PREFIX_SERVER}/client-portal/ticket-categories`, clientPortalTicketCategoriesRoutes);


app.use(errorHandler);

io.on('connection', (socket) => {
  socket.emit('connected', { status: true, message: 'Socket connected' });

  socket.on('notification', (payload) => {
    if (payload?.action !== 'reload') {
      return;
    }

    io.emit('notification', { action: 'reload' });
  });
});

const port = Number(process.env.PORT || 3000);

testConnection()
  .then(() => {
    server.listen(port, () => {
      console.log(`Server listening on port ${port}`);
    });
  })
  .catch((error) => {
    console.error('Database connection failed:', error.message);
    process.exit(1);
  });
